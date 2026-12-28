import { describe, it, expect } from 'vitest';
import {
  createMatchState,
  stepMatch,
  startSecondHalf,
  createEmptyInput,
  buildMatchSummary,
  simulateFullMatchFast,
  kickBall,
  getAttackDir,
} from '../src/game/engine';
import { TEAMS } from '../src/data/teams';
import { PITCH } from '../src/game/constants';
import type { Difficulty, MatchSettings, MatchState, PlayerState, Weather } from '../src/game/types';

// Tester 07 — outfield AI & whole-match simulation.

const DT = 1 / 60;

function settings(over: Partial<MatchSettings> = {}): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 1,
    timeOfDay: 'day',
    weather: 'clear',
    stadiumId: 'x',
    camera: 'tele',
    extraTime: false,
    penalties: false,
    controlSide: 'spectate',
    ...over,
  };
}

interface RunInfo {
  ticks: number;
  liveSeconds: number;
  nonFinite: number;
  offPitchPlayers: number;
  ballOffWorld: number;
  maxLiveBallFrozenTicks: number;
  maxTicksInOnePhase: number;
  finished: boolean;
}

/** Drive a whole match like the UI does (startSecondHalf pressed immediately at breaks). */
function runMatch(s: MatchState, dt = DT, maxTicks = 60 * 60 * 15): RunInfo {
  const input = createEmptyInput();
  const info: RunInfo = {
    ticks: 0,
    liveSeconds: 0,
    nonFinite: 0,
    offPitchPlayers: 0,
    ballOffWorld: 0,
    maxLiveBallFrozenTicks: 0,
    maxTicksInOnePhase: 0,
    finished: false,
  };
  let frozen = 0;
  let lastBall = { ...s.ball.pos };
  let lastPhase = s.phase;
  let phaseTicks = 0;
  while (s.phase !== 'fulltime' && info.ticks < maxTicks) {
    if (s.phase === 'halftime' || s.phase === 'extra-time-break') startSecondHalf(s);
    const wasLive = s.phase === 'live';
    stepMatch(s, dt, input);
    info.ticks++;
    if (wasLive) info.liveSeconds += dt;

    if (s.phase === lastPhase) {
      phaseTicks++;
      // A penalty shootout / live half legitimately lasts long; track the others.
      if (s.phase !== 'live' && s.phase !== 'penalty-shootout') info.maxTicksInOnePhase = Math.max(info.maxTicksInOnePhase, phaseTicks);
    } else {
      lastPhase = s.phase;
      phaseTicks = 0;
    }

    const b = s.ball.pos;
    if (![b.x, b.y, b.z, s.ball.vel.x, s.ball.vel.y, s.ball.vel.z].every(Number.isFinite)) info.nonFinite++;
    if (Math.abs(b.x) > PITCH.HALF_LENGTH + PITCH.GOAL_DEPTH + 3 || Math.abs(b.z) > PITCH.HALF_WIDTH + 3 || b.y < 0 || b.y > 60) info.ballOffWorld++;
    if (s.phase === 'live' && wasLive && Math.hypot(b.x - lastBall.x, b.y - lastBall.y, b.z - lastBall.z) < 1e-9) {
      frozen++;
      info.maxLiveBallFrozenTicks = Math.max(info.maxLiveBallFrozenTicks, frozen);
    } else frozen = 0;
    lastBall = { ...b };

    for (const p of s.players) {
      if (![p.pos.x, p.pos.z, p.vel.x, p.vel.z, p.stamina, p.facing].every(Number.isFinite)) info.nonFinite++;
      if (p.subbedOut || p.redCarded) continue;
      if (Math.abs(p.pos.x) > PITCH.HALF_LENGTH + 1.6 || Math.abs(p.pos.z) > PITCH.HALF_WIDTH + 1.6) info.offPitchPlayers++;
    }
  }
  info.finished = s.phase === 'fulltime';
  return info;
}

function expectConsistentStats(s: MatchState, info: RunInfo, label: string) {
  for (const side of ['home', 'away'] as const) {
    const st = s.stats[side];
    const score = side === 'home' ? s.homeScore : s.awayScore;
    const mine = s.players.filter((p) => p.team === side);
    expect(st.shotsOnTarget, `${label} ${side} SOT<=shots`).toBeLessThanOrEqual(st.shots);
    expect(st.passesCompleted, `${label} ${side} completed<=attempted`).toBeLessThanOrEqual(st.passesAttempted);
    // team totals == sum of player stats
    expect(mine.reduce((a, p) => a + p.stats.shots, 0), `${label} ${side} shots sum`).toBe(st.shots);
    expect(mine.reduce((a, p) => a + p.stats.passesAttempted, 0), `${label} ${side} passes sum`).toBe(st.passesAttempted);
    expect(mine.reduce((a, p) => a + p.stats.passesCompleted, 0), `${label} ${side} completed sum`).toBe(st.passesCompleted);
    expect(mine.reduce((a, p) => a + p.stats.saves, 0), `${label} ${side} saves sum`).toBe(st.saves);
    // goals: events and player tallies match the scoreline
    const goalEvents = s.events.filter((e) => e.team === side && (e.type === 'goal' || e.type === 'own-goal' || e.type === 'penalty-goal'));
    expect(goalEvents.length, `${label} ${side} goal events == score`).toBe(score);
    const ownGoalsForUs = s.events.filter((e) => e.team === side && e.type === 'own-goal').length;
    expect(mine.reduce((a, p) => a + p.stats.goals, 0) + ownGoalsForUs, `${label} ${side} scorer tallies`).toBe(score);
    for (const p of mine) {
      expect(p.stats.rating, `${label} rating range`).toBeGreaterThanOrEqual(4);
      expect(p.stats.rating, `${label} rating range`).toBeLessThanOrEqual(10);
      expect(p.stamina).toBeGreaterThanOrEqual(0);
      expect(p.stamina).toBeLessThanOrEqual(100);
    }
    // non-negative integer counters
    for (const k of ['shots', 'shotsOnTarget', 'passesAttempted', 'passesCompleted', 'tackles', 'fouls', 'corners', 'offsides', 'yellowCards', 'redCards', 'saves', 'postHits'] as const) {
      expect(Number.isInteger(st[k]) && st[k] >= 0, `${label} ${side}.${k}=${st[k]}`).toBe(true);
    }
  }
  // possession only accrues in live play and sums to the live time
  const possSum = s.stats.home.possessionTime + s.stats.away.possessionTime;
  expect(Math.abs(possSum - info.liveSeconds), `${label} possession sum`).toBeLessThan(0.05);
  // a 90-minute match can't plausibly have a basketball score
  expect(s.homeScore + s.awayScore, `${label} total goals`).toBeLessThan(15);
  // winner consistent with score
  const sum = buildMatchSummary(s);
  if (!s.penaltyShootout) {
    const exp = s.homeScore > s.awayScore ? 'home' : s.awayScore > s.homeScore ? 'away' : 'draw';
    expect(s.winner, `${label} winner`).toBe(exp);
    expect(sum.winner).toBe(exp);
  }
  expect(sum.homeScore).toBe(s.homeScore);
  expect(sum.awayScore).toBe(s.awayScore);
}

/**
 * Put a freshly created match (first half: home attacks +X) into open play with every player
 * frozen (stunned) and parked along one touchline, deep in their own half, except `awake`.
 */
function openPlay(s: MatchState, awake: PlayerState[] = []) {
  s.phase = 'live';
  s.setPiece = null;
  s.bannerTimer = 0;
  const idx = { home: 0, away: 0 };
  for (const p of s.players) {
    p.hasBall = false;
    p.vel = { x: 0, y: 0, z: 0 };
    p.kickCooldown = 0;
    if (awake.includes(p)) {
      p.stunTimer = 0;
    } else {
      p.stunTimer = 999;
      const dir = getAttackDir(s, p.team);
      p.pos = { x: -dir * 46, y: 0, z: -33 + idx[p.team]++ * 0.95 };
    }
  }
  s.ball.ownerId = null;
  s.ball.outOfBoundsCooldown = 0;
}

function playerBy(s: MatchState, team: 'home' | 'away', pos: PlayerState['assignedPosition'], nth = 0): PlayerState {
  return s.players.filter((p) => p.team === team && p.assignedPosition === pos)[nth];
}

function stepUntil(s: MatchState, pred: () => boolean, maxTicks = 600): boolean {
  for (let i = 0; i < maxTicks; i++) {
    if (pred()) return true;
    stepMatch(s, DT, createEmptyInput());
  }
  return pred();
}

/** All final scores a best-of-5 alternating (home first) shootout + sudden death can end on. */
function reachableShootoutScores(maxRounds = 40): Set<string> {
  const out = new Set<string>();
  const seen = new Set<string>();
  const decided = (h: number, a: number, hk: number, ak: number): boolean => {
    if (hk <= 5 && ak <= 5) {
      if (h > a + (5 - ak)) return true;
      if (a > h + (5 - hk)) return true;
      return hk === 5 && ak === 5 && h !== a;
    }
    return hk === ak && h !== a;
  };
  const stack: Array<[number, number, number, number]> = [[0, 0, 0, 0]];
  while (stack.length) {
    const [h, a, hk, ak] = stack.pop()!;
    const key = `${h},${a},${hk},${ak}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (decided(h, a, hk, ak)) {
      out.add(`${h}-${a}`);
      continue;
    }
    if (hk > maxRounds) continue;
    if (hk === ak) stack.push([h + 1, a, hk + 1, ak], [h, a, hk + 1, ak]);
    else stack.push([h, a + 1, hk, ak + 1], [h, a, hk, ak + 1]);
  }
  return out;
}

describe('agent 07 — AI-vs-AI full matches via stepMatch', () => {
  const diffs: Difficulty[] = ['amateur', 'semi-pro', 'professional', 'world-class', 'legendary'];
  const weathers: Weather[] = ['clear', 'rain', 'snow'];
  const cases = Array.from({ length: 5 }, (_, i) => ({
    seed: 4242 + i * 97,
    home: (i * 7) % TEAMS.length,
    away: (i * 13 + 5) % TEAMS.length,
    difficulty: diffs[i % diffs.length],
    weather: weathers[i % weathers.length],
  }));

  for (const c of cases) {
    it(`${TEAMS[c.home].shortName} v ${TEAMS[c.away].shortName} (${c.difficulty}, ${c.weather}, seed ${c.seed}) finishes cleanly with consistent stats`, () => {
      const s = createMatchState(TEAMS[c.home], TEAMS[c.away], settings({ difficulty: c.difficulty, weather: c.weather }), c.seed);
      const info = runMatch(s, 1 / 30);
      const label = `seed ${c.seed}`;
      expect(info.finished, `${label} reached fulltime`).toBe(true);
      expect(s.period).toBe(2);
      expect(info.nonFinite, `${label} NaN/Infinity samples`).toBe(0);
      expect(info.offPitchPlayers, `${label} players off pitch`).toBe(0);
      expect(info.ballOffWorld, `${label} ball out of world`).toBe(0);
      // the ball must never sit perfectly frozen in live play for a whole second
      expect(info.maxLiveBallFrozenTicks, `${label} ball frozen in live play`).toBeLessThan(30);
      // no non-live phase (kickoff / set piece / goal / replay) should hang for > 10 s real time
      expect(info.maxTicksInOnePhase, `${label} stuck phase`).toBeLessThan(300);
      // AI actually plays football
      expect(s.stats.home.passesAttempted + s.stats.away.passesAttempted).toBeGreaterThan(10);
      expect(s.stats.home.shots + s.stats.away.shots).toBeGreaterThan(0);
      expect(s.clockSeconds).toBeGreaterThanOrEqual(90 * 60);
      expect(s.clockSeconds).toBeLessThan(97 * 60);
      expectConsistentStats(s, info, label);
    });
  }

  it('is deterministic for a given seed', () => {
    const a = createMatchState(TEAMS[3], TEAMS[8], settings(), 777);
    const b = createMatchState(TEAMS[3], TEAMS[8], settings(), 777);
    runMatch(a, 1 / 30, 1500);
    runMatch(b, 1 / 30, 1500);
    expect(a.homeScore).toBe(b.homeScore);
    expect(a.awayScore).toBe(b.awayScore);
    expect(a.stats).toEqual(b.stats);
    expect(a.ball.pos).toEqual(b.ball.pos);
  });

  it('runs at the 20 fps dt clamp (0.05 s) without breaking, and a 144 fps stretch stays sane', () => {
    const s = createMatchState(TEAMS[1], TEAMS[2], settings({ weather: 'rain' }), 31337);
    const info = runMatch(s, 0.05);
    expect(info.finished).toBe(true);
    expect(info.nonFinite).toBe(0);
    expect(info.offPitchPlayers).toBe(0);
    expectConsistentStats(s, info, 'dt=0.05');
    const f = createMatchState(TEAMS[1], TEAMS[2], settings({ weather: 'snow' }), 31337);
    const fi = runMatch(f, 1 / 144, 144 * 15);
    expect(fi.nonFinite).toBe(0);
    expect(fi.offPitchPlayers).toBe(0);
    expect(f.clockSeconds).toBeGreaterThan(5 * 60);
  });

  it('a match with a human side that never touches the controls still ends (AI teammates keep playing)', () => {
    const s = createMatchState(TEAMS[0], TEAMS[5], settings({ controlSide: 'home' }), 2024);
    const info = runMatch(s, 1 / 30);
    expect(info.finished).toBe(true);
    expect(info.nonFinite).toBe(0);
    expect(info.offPitchPlayers).toBe(0);
  });

  it('a level knockout match goes through extra time and a shootout and produces a valid winner', () => {
    // Re-pinned by fixer B: the level-after-120-minutes seed shifts with every physics/engine change,
    // so search a few seeds at runtime (originally seed 16) and keep the first that reaches penalties.
    let found: MatchState | null = null;
    let info: RunInfo | null = null;
    const tried: number[] = [];
    for (const seed of [16, ...Array.from({ length: 30 }, (_, i) => i + 1).filter((n) => n !== 16)]) {
      tried.push(seed);
      const s = createMatchState(TEAMS[4], TEAMS[6], settings({ extraTime: true, penalties: true }), seed);
      const r = runMatch(s, 1 / 30, 60 * 30 * 30);
      if (s.penaltyShootout) {
        found = s;
        info = r;
        break;
      }
    }
    expect(found, `no seed in ${tried.join(',')} reached penalties`).not.toBeNull();
    info = info!;
    found = found!;
    expect(info.finished).toBe(true);
    expect(info.nonFinite).toBe(0);
    expect(info.offPitchPlayers).toBe(0);
    expect(found.penaltyShootout, 'reached penalties').not.toBeNull();
    const s = found!;
    const pen = s.penaltyShootout!;
    expect(s.period).toBe(4);
    expect(s.homeScore).toBe(s.awayScore);
    expect(pen.winner).not.toBeNull();
    expect(s.winner).toBe(pen.winner);
    expect(reachableShootoutScores().has(`${pen.homeScore}-${pen.awayScore}`), `${pen.homeScore}-${pen.awayScore}`).toBe(true);
    expect(pen.kicks.filter((k) => k.scored && k.team === 'home').length).toBe(pen.homeScore);
    expect(pen.kicks.filter((k) => k.scored && k.team === 'away').length).toBe(pen.awayScore);
    expect(buildMatchSummary(s).winner).toBe(pen.winner);
  }, 120_000);

  it('BUG: goalkeeper saves never exceed the opponent\'s shots on target (seed 9005, amateur, snow)', () => {
    // Saves are credited when a keeper claims ANY fast opponent ball (crosses, passes) and when
    // it parries a ball the shots-on-target estimate called off target.
    const s = createMatchState(TEAMS[25], TEAMS[13], settings({ difficulty: 'amateur', weather: 'snow' }), 9005);
    const info = runMatch(s);
    expect(info.finished).toBe(true);
    expect(s.stats.home.saves, 'home saves <= away shots on target').toBeLessThanOrEqual(s.stats.away.shotsOnTarget);
    expect(s.stats.away.saves, 'away saves <= home shots on target').toBeLessThanOrEqual(s.stats.home.shotsOnTarget);
  });
});

describe('agent 07 — outfield AI behaviour (constructed situations)', () => {
  it('an unmarked AI attacker 10 m out shoots within a second', () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 11);
    const st = playerBy(s, 'home', 'FWD');
    openPlay(s, [st]);
    const dir = getAttackDir(s, 'home');
    st.pos = { x: dir * (PITCH.HALF_LENGTH - 10), y: 0, z: 1 };
    st.aiDecisionTimer = 0;
    s.ball.pos = { x: st.pos.x + dir * 0.6, y: PITCH.BALL_RADIUS, z: 1 };
    stepUntil(s, () => s.ball.ownerId === st.id, 10);
    expect(s.ball.ownerId).toBe(st.id);
    stepUntil(s, () => s.stats.home.shots > 0, 60);
    expect(s.stats.home.shots).toBe(1);
  });

  it('the nearest defender closes down an opposing ball carrier', () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 12);
    const carrier = playerBy(s, 'home', 'MID');
    const def = playerBy(s, 'away', 'DEF');
    openPlay(s, [def]);
    carrier.stunTimer = 999; // frozen carrier that still owns the ball
    carrier.pos = { x: 0, y: 0, z: 0 };
    def.pos = { x: 15, y: 0, z: 5 };
    s.ball.ownerId = carrier.id;
    carrier.hasBall = true;
    const d0 = Math.hypot(def.pos.x - carrier.pos.x, def.pos.z - carrier.pos.z);
    for (let i = 0; i < 60; i++) stepMatch(s, DT);
    const d1 = Math.hypot(def.pos.x - carrier.pos.x, def.pos.z - carrier.pos.z);
    expect(d1).toBeLessThan(d0 - 3);
  });

  it('red-carded and subbed-out players are frozen and never receive the ball', () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 13);
    const red = playerBy(s, 'home', 'MID');
    red.redCarded = true;
    const before = { ...red.pos };
    const info = runMatch(s, 1 / 30);
    expect(info.finished).toBe(true);
    expect(red.pos).toEqual(before);
    expect(red.stats.passesAttempted + red.stats.shots).toBe(0);
    expect(s.players.filter((p) => p.team === 'home' && !p.redCarded).length).toBeGreaterThanOrEqual(7);
  });

  it('BUG: the passer is credited with an assist when the receiver scores', () => {
    // Two causes: (1) handleBallPickup nulls ball.lastPasserId as soon as the pass is completed,
    // so by the time the receiver shoots there is no passer left to credit; (2) the 8 s assist
    // window is measured on the compressed match clock (45x real time at 1-min halves), i.e.
    // ~0.2 real seconds. Assists are NEVER awarded (0 assists in 60 AI matches / 78 goals).
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 21);
    const a = playerBy(s, 'home', 'MID');
    const b = playerBy(s, 'home', 'FWD');
    openPlay(s, [a, b]);
    const dir = getAttackDir(s, 'home');
    a.pos = { x: dir * 28, y: 0, z: 0 };
    b.pos = { x: dir * 38, y: 0, z: 0 };
    a.aiDecisionTimer = 99;
    b.aiDecisionTimer = 99;
    s.ball.pos = { x: a.pos.x + dir * 0.6, y: PITCH.BALL_RADIUS, z: 0 };
    stepUntil(s, () => s.ball.ownerId === a.id, 5);
    kickBall(s, a, b.pos.x, b.pos.z, 14, 0.2, 0, 0, 'pass');
    a.stunTimer = 999; // passer stands still from here
    expect(stepUntil(s, () => s.ball.ownerId === b.id, 120), 'B receives the pass').toBe(true);
    expect(a.stats.passesCompleted).toBe(1);
    kickBall(s, b, dir * PITCH.HALF_LENGTH, 0, 25, 1.0, 0, 0, 'shot');
    expect(stepUntil(s, () => s.phase === 'goal', 120), 'shot goes in').toBe(true);
    expect(b.stats.goals).toBe(1);
    expect(a.stats.assists).toBe(1);
  });

  it('BUG: an intercepted pass is not later counted as completed when a teammate wins the ball back', () => {
    // lastPasserId/lastPasserTeam are only cleared when a TEAMMATE receives, so after an
    // interception the stale pass is credited to the original passer on the next pickup.
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 22);
    const a = playerBy(s, 'home', 'MID');
    const e = playerBy(s, 'home', 'MID', 1);
    const c = playerBy(s, 'away', 'MID');
    openPlay(s, [a, c, e]);
    a.pos = { x: 0, y: 0, z: 0 };
    c.pos = { x: 8, y: 0, z: 0 };
    e.pos = { x: 8, y: 0, z: 6 };
    for (const p of [a, c, e]) p.aiDecisionTimer = 99;
    s.ball.pos = { x: 0.6, y: PITCH.BALL_RADIUS, z: 0 };
    stepUntil(s, () => s.ball.ownerId === a.id, 5);
    kickBall(s, a, 20, 0, 12, 0.1, 0, 0, 'pass'); // straight at the opponent
    a.stunTimer = 999;
    expect(stepUntil(s, () => s.ball.ownerId === c.id, 120), 'opponent intercepts').toBe(true);
    expect(a.stats.passesCompleted).toBe(0);
    // the interceptor immediately loses it: miscontrolled ball rolls to E
    kickBall(s, c, e.pos.x, e.pos.z, 7, 0, 0, 0, 'clear');
    c.stunTimer = 999;
    expect(stepUntil(s, () => s.ball.ownerId === e.id, 180), 'E picks up the loose ball').toBe(true);
    expect(a.stats.passesCompleted).toBe(0);
    expect(s.stats.home.passesCompleted).toBe(0);
  });

  it('after a normal goal the conceding team kicks off', () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 23);
    const shooter = playerBy(s, 'away', 'FWD');
    openPlay(s);
    // home defends -X in the first half
    s.ball.pos = { x: -(PITCH.HALF_LENGTH - 3), y: 0.3, z: 0 };
    s.ball.vel = { x: -20, y: 0, z: 0 };
    s.ball.lastTouchTeam = 'away';
    s.ball.lastTouchPlayerId = shooter.id;
    expect(stepUntil(s, () => s.phase === 'goal', 60)).toBe(true);
    expect(s.awayScore).toBe(1);
    expect(stepUntil(s, () => s.phase === 'kickoff', 400)).toBe(true);
    expect(s.setPiece?.team).toBe('home');
  });

  it('BUG: after an OWN goal the conceding team (not the team that benefited) kicks off', () => {
    // lastGoalScorerId is the own-goal scorer, and kickoff goes to getOpponent(scorer.team),
    // i.e. to the team that was just gifted the goal.
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 24);
    const unlucky = playerBy(s, 'home', 'DEF');
    openPlay(s);
    s.ball.pos = { x: -(PITCH.HALF_LENGTH - 3), y: 0.3, z: 0 };
    s.ball.vel = { x: -20, y: 0, z: 0 };
    s.ball.lastTouchTeam = 'home';
    s.ball.lastTouchPlayerId = unlucky.id;
    expect(stepUntil(s, () => s.phase === 'goal', 60)).toBe(true);
    expect(s.awayScore).toBe(1);
    expect(s.events.some((e) => e.type === 'own-goal')).toBe(true);
    expect(stepUntil(s, () => s.phase === 'kickoff', 400)).toBe(true);
    expect(s.setPiece?.team).toBe('home');
  });

  it('a keeper claiming an opponent\'s cross across the box is not credited with a save', () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings(), 25);
    const gk = playerBy(s, 'away', 'GK'); // defends +X in the first half
    const crosser = playerBy(s, 'home', 'MID');
    openPlay(s, [gk]);
    gk.pos = { x: PITCH.HALF_LENGTH - 3, y: 0, z: 0 };
    s.ball.pos = { x: PITCH.HALF_LENGTH - 5, y: 0.5, z: -6 };
    s.ball.vel = { x: 0, y: 0, z: 14 };
    s.ball.lastTouchTeam = 'home';
    s.ball.lastTouchPlayerId = crosser.id;
    expect(stepUntil(s, () => s.ball.ownerId === gk.id, 90), 'keeper claims the cross').toBe(true);
    expect(s.stats.home.shots).toBe(0);
    expect(s.stats.away.saves).toBe(0);
  });
});

describe('agent 07 — simulateFullMatchFast', () => {
  it('is deterministic and produces sane, internally consistent results across many seeds and pairings', () => {
    for (let i = 0; i < 400; i++) {
      const h = TEAMS[i % TEAMS.length];
      const a = TEAMS[(i * 7 + 3) % TEAMS.length];
      const allowDraw = i % 2 === 0;
      const r = simulateFullMatchFast(h, a, allowDraw, 1000 + i);
      expect(simulateFullMatchFast(h, a, allowDraw, 1000 + i)).toEqual(r);
      for (const n of [r.homeScore, r.awayScore]) {
        expect(Number.isInteger(n) && n >= 0 && n <= 10, `score ${n}`).toBe(true);
      }
      const exp = r.homeScore > r.awayScore ? 'home' : r.awayScore > r.homeScore ? 'away' : 'draw';
      if (r.homePenScore === undefined) {
        expect(r.winner).toBe(exp);
      } else {
        expect(r.homeScore).toBe(r.awayScore);
        expect(r.winner).toBe(r.homePenScore > r.awayPenScore! ? 'home' : 'away');
      }
      if (!allowDraw) expect(r.winner).not.toBe('draw');
      expect(r.scorers.filter((x) => x.team === 'home').length).toBe(r.homeScore);
      expect(r.scorers.filter((x) => x.team === 'away').length).toBe(r.awayScore);
      for (const sc of r.scorers) {
        const team = sc.team === 'home' ? h : a;
        expect(team.players.some((p) => p.id === sc.playerId)).toBe(true);
        expect(sc.minute).toBeGreaterThanOrEqual(1);
        expect(sc.minute).toBeLessThanOrEqual(90);
      }
      for (const side of ['home', 'away'] as const) {
        const st = r.stats[side];
        const goals = side === 'home' ? r.homeScore : r.awayScore;
        expect(st.shotsOnTarget).toBeLessThanOrEqual(st.shots);
        expect(st.shotsOnTarget).toBeGreaterThanOrEqual(goals);
        expect(st.passesCompleted).toBeLessThanOrEqual(st.passesAttempted);
        expect(Number.isFinite(st.xg) && st.xg >= 0).toBe(true);
      }
      expect(r.stats.home.possessionTime + r.stats.away.possessionTime).toBeCloseTo(100, 5);
      expect([...h.players, ...a.players].some((p) => p.id === r.motmPlayerId)).toBe(true);
    }
  });

  it('BUG: penalty shootout scores are ones a real best-of-5 shootout can end on', () => {
    // homePenScore/awayPenScore are each drawn independently from 3..5, so e.g. 3-5 comes out
    // (~12% of shootouts) — impossible, the shootout would have ended 3-4 or 2-4 earlier.
    const valid = reachableShootoutScores();
    const bad: string[] = [];
    for (let seed = 1; seed <= 3000; seed++) {
      const r = simulateFullMatchFast(TEAMS[0], TEAMS[0], false, seed);
      if (r.homePenScore === undefined) continue;
      const k = `${r.homePenScore}-${r.awayPenScore}`;
      if (!valid.has(k) && !bad.includes(k)) bad.push(k);
    }
    expect(bad).toEqual([]);
  });
});
