import { describe, it, expect } from 'vitest';
import {
  createMatchState,
  createEmptyInput,
  stepMatch,
  startSecondHalf,
  buildMatchSummary,
  kickBall,
  skipReplay,
} from '../src/game/engine';
import { PITCH } from '../src/game/constants';
import { TEAMS, getTeamById } from '../src/data/teams';
import { createTournament, applyTournamentResult } from '../src/modes/tournament';
import type { MatchSettings, MatchState, PlayerState, TeamData } from '../src/game/types';

const DT = 1 / 60;

function settings(over: Partial<MatchSettings> = {}): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 2,
    timeOfDay: 'day',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: 'tele',
    extraTime: false,
    penalties: false,
    controlSide: 'spectate',
    ...over,
  };
}

const HOME: TeamData = TEAMS[0];
const AWAY: TeamData = TEAMS[1];

function newMatch(over: Partial<MatchSettings> = {}, seed = 4242, home = HOME, away = AWAY): MatchState {
  return createMatchState(home, away, settings(over), seed);
}

function outfield(state: MatchState, team: 'home' | 'away'): PlayerState[] {
  return state.players.filter((p) => p.team === team && p.assignedPosition !== 'GK' && !p.subbedOut);
}

/** Freeze every player (stunned players can't pick up the ball or move by AI). */
function freezeAll(state: MatchState): void {
  for (const p of state.players) {
    p.stunTimer = 999;
    p.vel = { x: 0, y: 0, z: 0 };
    p.hasBall = false;
  }
}

/** Put the match in live play with a free ball heading into a goal. */
function setupShotIntoGoal(state: MatchState, side: 'left' | 'right', toucher: PlayerState, speed = 24, z = 0): void {
  state.phase = 'live';
  state.setPiece = null;
  freezeAll(state);
  state.ball.ownerId = null;
  const sign = side === 'right' ? 1 : -1;
  state.ball.pos = { x: sign * (PITCH.HALF_LENGTH - 6), y: PITCH.BALL_RADIUS, z };
  state.ball.vel = { x: sign * speed, y: 0, z: 0 };
  state.ball.spin = { x: 0, y: 0, z: 0 };
  state.ball.outOfBoundsCooldown = 0;
  state.ball.inGoal = null;
  state.ball.lastTouchTeam = toucher.team;
  state.ball.lastTouchPlayerId = toucher.id;
  state.ball.lastPasserId = null;
  state.ball.lastPasserTeam = null;
}

function stepUntil(state: MatchState, pred: (s: MatchState) => boolean, maxTicks = 2000, dt = DT): number {
  for (let i = 0; i < maxTicks; i++) {
    if (pred(state)) return i;
    stepMatch(state, dt, createEmptyInput());
  }
  return pred(state) ? maxTicks : -1;
}

function scoreScriptedGoal(state: MatchState, side: 'left' | 'right', toucher: PlayerState, speed = 24): void {
  setupShotIntoGoal(state, side, toucher, speed);
  const ticks = stepUntil(state, (s) => s.phase === 'goal', 300);
  expect(ticks).toBeGreaterThanOrEqual(0);
}

/** From the goal phase, run until the restart kickoff is set up. */
function runToRestart(state: MatchState): void {
  const ticks = stepUntil(state, (s) => s.phase === 'kickoff' || s.phase === 'set-piece' || s.phase === 'live', 5000);
  expect(ticks).toBeGreaterThanOrEqual(0);
}

describe('Agent 03 — goals: handleGoalScored & restarts', () => {
  describe('score and event attribution', () => {
    it('home goal into +X goal in the first half counts for home with full attribution', () => {
      const s = newMatch();
      expect(s.homeAttackDir).toBe(1);
      const striker = outfield(s, 'home')[9];
      const stoppageBefore = s.stoppageMinutes;
      scoreScriptedGoal(s, 'right', striker);
      expect(s.homeScore).toBe(1);
      expect(s.awayScore).toBe(0);
      expect(striker.stats.goals).toBe(1);
      expect(s.lastGoalScorerId).toBe(striker.id);
      const goals = s.events.filter((e) => e.type === 'goal');
      expect(goals).toHaveLength(1);
      expect(goals[0]).toMatchObject({ team: 'home', playerId: striker.id, playerName: striker.data.name, period: 1 });
      expect(s.bannerText).toBe('GOAL!');
      expect(s.bannerSubtext).toContain('1 – 0');
      expect(s.stoppageMinutes).toBeGreaterThan(stoppageBefore);
      expect(s.commentary.some((c) => c.tone === 'goal')).toBe(true);
      expect(s.audioQueue.some((a) => a.type === 'goal-roar')).toBe(true);
      // Scoring team celebrates, conceding team doesn't
      expect(s.players.filter((p) => p.team === 'home').every((p) => p.action === 'celebrate')).toBe(true);
      expect(s.players.filter((p) => p.team === 'away').some((p) => p.action === 'celebrate')).toBe(false);
    });

    it('away goal into -X goal in the first half counts for away', () => {
      const s = newMatch();
      const striker = outfield(s, 'away')[9];
      scoreScriptedGoal(s, 'left', striker);
      expect(s.awayScore).toBe(1);
      expect(s.homeScore).toBe(0);
      expect(striker.stats.goals).toBe(1);
      expect(s.events.find((e) => e.type === 'goal')?.team).toBe('away');
    });

    it('after ends swap at half-time, home scores into the -X goal', () => {
      const s = newMatch();
      s.phase = 'halftime';
      startSecondHalf(s);
      expect(s.period).toBe(2);
      expect(s.homeAttackDir).toBe(-1);
      const striker = outfield(s, 'home')[9];
      scoreScriptedGoal(s, 'left', striker);
      expect(s.homeScore).toBe(1);
      expect(s.awayScore).toBe(0);
      expect(s.events.find((e) => e.type === 'goal')).toMatchObject({ team: 'home', period: 2 });
    });

    it('own goal: defender touching into own net credits the opponent, not the defender', () => {
      const s = newMatch();
      const defender = outfield(s, 'away')[0]; // away defends +X in first half
      const ratingBefore = defender.stats.rating;
      scoreScriptedGoal(s, 'right', defender);
      expect(s.homeScore).toBe(1);
      expect(s.awayScore).toBe(0);
      expect(defender.stats.goals).toBe(0);
      const og = s.events.filter((e) => e.type === 'own-goal');
      expect(og).toHaveLength(1);
      expect(og[0]).toMatchObject({ team: 'home', playerId: defender.id });
      expect(s.events.some((e) => e.type === 'goal')).toBe(false);
      expect(s.bannerText).toBe('OWN GOAL');
      expect(defender.stats.rating).toBeLessThan(ratingBefore);
      // home celebrate (scoring team)
      expect(s.players.filter((p) => p.team === 'home').every((p) => p.action === 'celebrate')).toBe(true);
    });

    it('a goal is counted exactly once — the goal phase never re-awards it', () => {
      const s = newMatch();
      const striker = outfield(s, 'home')[9];
      scoreScriptedGoal(s, 'right', striker);
      // keep stepping through the whole celebration
      for (let i = 0; i < 400 && s.phase === 'goal'; i++) stepMatch(s, DT, createEmptyInput());
      expect(s.homeScore).toBe(1);
      expect(s.events.filter((e) => e.type === 'goal' || e.type === 'own-goal')).toHaveLength(1);
      expect(striker.stats.goals).toBe(1);
    });

    it('ball dribbled over the goal line between the posts is a goal', () => {
      const s = newMatch();
      const striker = outfield(s, 'home')[9];
      s.phase = 'live';
      s.setPiece = null;
      freezeAll(s);
      striker.stunTimer = 0;
      // keep striker as a non-controlled AI player but force it onto the line, facing goal
      striker.pos = { x: PITCH.HALF_LENGTH + 0.1, y: 0, z: 0 };
      striker.facing = 0;
      s.ball.ownerId = striker.id;
      striker.hasBall = true;
      s.ball.lastTouchPlayerId = striker.id;
      s.ball.lastTouchTeam = 'home';
      striker.stunTimer = 999; // frozen in place, ball carried 0.6m ahead => over the line
      stepMatch(s, DT, createEmptyInput());
      expect(s.phase).toBe('goal');
      expect(s.homeScore).toBe(1);
    });

    it('shot wide of the post is not a goal', () => {
      const s = newMatch();
      const striker = outfield(s, 'home')[9];
      setupShotIntoGoal(s, 'right', striker, 24, PITCH.GOAL_HALF_WIDTH + 1.5);
      stepUntil(s, (st) => st.phase !== 'live', 300);
      expect(s.homeScore).toBe(0);
      expect(s.phase).not.toBe('goal');
    });
  });

  describe('assists', () => {
    it('BUG: pass -> teammate receives -> teammate scores credits an assist to the passer', () => {
      const s = newMatch();
      s.phase = 'live';
      s.setPiece = null;
      freezeAll(s);
      const [passer, scorer] = [outfield(s, 'home')[5], outfield(s, 'home')[9]];
      // move everyone else far away so nobody intercepts
      for (const p of s.players) {
        if (p !== passer && p !== scorer) p.pos = { x: -40, y: 0, z: (p.team === 'home' ? 1 : -1) * 33 };
      }
      // two away players stay deep (frozen, far to the side) so the receiver is onside
      const awayOut = outfield(s, 'away');
      awayOut[0].pos = { x: 48, y: 0, z: 30 };
      awayOut[1].pos = { x: 48, y: 0, z: -30 };
      passer.pos = { x: 20, y: 0, z: 0 };
      scorer.pos = { x: 30, y: 0, z: 0 };
      s.ball.pos = { x: 20.6, y: PITCH.BALL_RADIUS, z: 0 };
      s.ball.vel = { x: 0, y: 0, z: 0 };
      s.ball.ownerId = null;
      scorer.stunTimer = 0;
      kickBall(s, passer, scorer.pos.x, scorer.pos.z, 12, 0, 0, 0, 'pass');
      expect(s.ball.lastPasserId).toBe(passer.id);
      // scorer receives (the receiver is an AI player and may move; that's fine)
      const t = stepUntil(s, (st) => st.ball.ownerId === scorer.id, 240);
      expect(t).toBeGreaterThanOrEqual(0);
      // scorer shoots into the empty net
      scorer.stunTimer = 999;
      scorer.kickCooldown = 0;
      kickBall(s, scorer, PITCH.HALF_LENGTH + 1, 0, 25, 0, 0, 0, 'shot');
      const g = stepUntil(s, (st) => st.phase === 'goal', 300);
      expect(g).toBeGreaterThanOrEqual(0);
      expect(s.homeScore).toBe(1);
      expect(scorer.stats.goals).toBe(1);
      expect(passer.stats.assists).toBe(1);
    });

    it('no assist is credited to an opponent or for an own goal', () => {
      const s = newMatch();
      const defender = outfield(s, 'away')[0];
      const homeMid = outfield(s, 'home')[5];
      setupShotIntoGoal(s, 'right', defender);
      s.ball.lastPasserId = homeMid.id;
      s.ball.lastPasserTeam = 'home';
      s.ball.lastPassTime = s.clockSeconds;
      stepUntil(s, (st) => st.phase === 'goal', 300);
      expect(s.homeScore).toBe(1);
      expect(s.players.reduce((n, p) => n + p.stats.assists, 0)).toBe(0);
    });
  });

  describe('kickoff restart after a goal', () => {
    it('spectate: after a home goal the away side kicks off from the centre spot', () => {
      const s = newMatch({ controlSide: 'spectate' });
      scoreScriptedGoal(s, 'right', outfield(s, 'home')[9]);
      runToRestart(s);
      expect(s.phase).toBe('kickoff');
      expect(s.setPiece?.type).toBe('kickoff');
      expect(s.setPiece?.team).toBe('away');
      expect(s.ball.pos.x).toBe(0);
      expect(s.ball.pos.z).toBe(0);
      expect(s.ball.inGoal).toBeNull();
      expect(s.ball.ownerId).toBeNull();
      expect(s.players.some((p) => p.action === 'celebrate')).toBe(false);
      // players lined up in their own halves
      for (const p of s.players.filter((pl) => !pl.subbedOut)) {
        const dir = p.team === 'home' ? s.homeAttackDir : -s.homeAttackDir;
        expect(p.pos.x * dir).toBeLessThanOrEqual(0.01);
      }
    });

    it('spectate: after an away goal the home side kicks off', () => {
      const s = newMatch({ controlSide: 'spectate' });
      scoreScriptedGoal(s, 'left', outfield(s, 'away')[9]);
      runToRestart(s);
      expect(s.setPiece?.team).toBe('home');
    });

    it('BUG: spectate: after an OWN goal the conceding team (own-goal scorer side) kicks off', () => {
      const s = newMatch({ controlSide: 'spectate' });
      const defender = outfield(s, 'away')[0];
      scoreScriptedGoal(s, 'right', defender); // home goes 1-0 via away own goal
      expect(s.homeScore).toBe(1);
      runToRestart(s);
      expect(s.setPiece?.type).toBe('kickoff');
      expect(s.setPiece?.team).toBe('away');
    });

    it('BUG: playing: after an OWN goal and the instant replay, the conceding team kicks off', () => {
      const s = newMatch({ controlSide: 'home' });
      // fill replay buffer via some live play
      s.phase = 'live';
      s.setPiece = null;
      for (let i = 0; i < 120; i++) stepMatch(s, DT, createEmptyInput());
      const homeDef = outfield(s, 'home')[0]; // home defends -X in first half
      scoreScriptedGoal(s, 'left', homeDef); // away goes ahead via home own goal
      expect(s.awayScore).toBe(1);
      expect(s.replayBuffer.length).toBeGreaterThan(35);
      const sawReplay = stepUntil(s, (st) => st.phase === 'replay', 400);
      expect(sawReplay).toBeGreaterThanOrEqual(0);
      runToRestart(s);
      expect(s.setPiece?.type).toBe('kickoff');
      expect(s.setPiece?.team).toBe('home');
    });

    it('playing: goal -> instant replay -> skip with a button -> conceding side kicks off', () => {
      const s = newMatch({ controlSide: 'home' });
      s.phase = 'live';
      s.setPiece = null;
      for (let i = 0; i < 120; i++) stepMatch(s, DT, createEmptyInput());
      scoreScriptedGoal(s, 'right', outfield(s, 'home')[9]);
      const r = stepUntil(s, (st) => st.phase === 'replay', 400);
      expect(r).toBeGreaterThanOrEqual(0);
      const clock = s.clockSeconds;
      stepMatch(s, DT, { ...createEmptyInput(), passJustPressed: true });
      expect(s.phase).toBe('kickoff');
      expect(s.setPiece?.team).toBe('away');
      expect(s.clockSeconds).toBe(clock); // no time runs in goal/replay
      expect(s.homeScore).toBe(1);
    });

    it('replay plays out by itself and returns to kickoff (no stuck replay)', () => {
      const s = newMatch({ controlSide: 'away' });
      s.phase = 'live';
      s.setPiece = null;
      for (let i = 0; i < 120; i++) stepMatch(s, DT, createEmptyInput());
      scoreScriptedGoal(s, 'right', outfield(s, 'home')[9]);
      stepUntil(s, (st) => st.phase === 'replay', 400);
      expect(s.phase).toBe('replay');
      const t = stepUntil(s, (st) => st.phase !== 'replay', 20000);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(s.phase).toBe('kickoff');
      expect(s.setPiece?.team).toBe('away');
      // calling skipReplay outside the replay phase is a no-op
      const snapshot = JSON.stringify(s.setPiece);
      skipReplay(s);
      expect(JSON.stringify(s.setPiece)).toBe(snapshot);
    });

    it('the kickoff after a goal is actually taken and play goes live again', () => {
      const s = newMatch({ controlSide: 'spectate' });
      scoreScriptedGoal(s, 'right', outfield(s, 'home')[9]);
      for (const p of s.players) p.stunTimer = 0;
      runToRestart(s);
      const t = stepUntil(s, (st) => st.phase === 'live', 600);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(s.ball.lastTouchTeam).toBe('away');
    });
  });

  describe('ball in the net during the celebration', () => {
    it('first half: ball stays inside the left net after a hard away shot', () => {
      const s = newMatch();
      scoreScriptedGoal(s, 'left', outfield(s, 'away')[9], 40);
      let maxX = -Infinity;
      for (let i = 0; i < 120 && s.phase === 'goal'; i++) {
        stepMatch(s, DT, createEmptyInput());
        maxX = Math.max(maxX, s.ball.pos.x);
      }
      expect(maxX).toBeLessThan(-PITCH.HALF_LENGTH + 0.5);
    });

    it('regression: second half: after a hard shot the ball stays inside the left net (does not teleport to the other goal)', () => {
      const s = newMatch();
      s.phase = 'halftime';
      startSecondHalf(s);
      expect(s.homeAttackDir).toBe(-1);
      scoreScriptedGoal(s, 'left', outfield(s, 'home')[9], 40);
      let maxX = -Infinity;
      for (let i = 0; i < 120 && s.phase === 'goal'; i++) {
        stepMatch(s, DT, createEmptyInput());
        maxX = Math.max(maxX, s.ball.pos.x);
      }
      expect(maxX).toBeLessThan(-PITCH.HALF_LENGTH + 0.5);
    });

    it('regression: second half: after a hard away shot the ball stays inside the right net', () => {
      const s = newMatch();
      s.phase = 'halftime';
      startSecondHalf(s);
      scoreScriptedGoal(s, 'right', outfield(s, 'away')[9], 40);
      expect(s.awayScore).toBe(1);
      let minX = Infinity;
      for (let i = 0; i < 120 && s.phase === 'goal'; i++) {
        stepMatch(s, DT, createEmptyInput());
        minX = Math.min(minX, s.ball.pos.x);
      }
      expect(minX).toBeGreaterThan(PITCH.HALF_LENGTH - 0.5);
    });
  });

  describe('goals at the end of a half', () => {
    it('goal in the final tick of the first half counts, then half-time follows with that score', () => {
      const s = newMatch({ controlSide: 'spectate' });
      const striker = outfield(s, 'home')[9];
      setupShotIntoGoal(s, 'right', striker, 30);
      // clock right at the end of normal time + stoppage
      const end = (45 + Math.ceil(s.stoppageMinutes)) * 60;
      s.clockSeconds = end - 8; // ~0.35 s of real time at 2-minute halves
      stepUntil(s, (st) => st.phase !== 'live', 300);
      expect(s.phase).toBe('goal');
      expect(s.homeScore).toBe(1);
      for (const p of s.players) p.stunTimer = 0;
      const t = stepUntil(s, (st) => st.phase === 'halftime', 5000);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(s.homeScore).toBe(1);
      expect(s.bannerSubtext).toContain('1 – 0');
      expect(s.events.filter((e) => e.type === 'goal')).toHaveLength(1);
    });

    it('ball still travelling when time is up does not count (whistle first)', () => {
      const s = newMatch({ controlSide: 'spectate' });
      setupShotIntoGoal(s, 'right', outfield(s, 'home')[9], 10);
      s.ball.pos.x = PITCH.HALF_LENGTH - 20;
      const end = (45 + Math.ceil(s.stoppageMinutes)) * 60;
      s.clockSeconds = end - 0.01;
      stepUntil(s, (st) => st.phase !== 'live', 300);
      expect(s.phase).toBe('halftime');
      expect(s.homeScore).toBe(0);
    });

    it('last-gasp winner in the second half decides the match', () => {
      const s = newMatch({ controlSide: 'spectate' });
      s.phase = 'halftime';
      startSecondHalf(s);
      const striker = outfield(s, 'away')[9];
      setupShotIntoGoal(s, 'right', striker, 30); // away attacks +X in 2nd half
      const end = (90 + Math.ceil(s.stoppageMinutes)) * 60;
      s.clockSeconds = end - 8; // ~0.35 s of real time at 2-minute halves
      stepUntil(s, (st) => st.phase !== 'live', 300);
      expect(s.phase).toBe('goal');
      for (const p of s.players) p.stunTimer = 0;
      const t = stepUntil(s, (st) => st.phase === 'fulltime', 5000);
      expect(t).toBeGreaterThanOrEqual(0);
      expect(s.awayScore).toBe(1);
      expect(s.winner).toBe('away');
      const sum = buildMatchSummary(s);
      expect(sum.winner).toBe('away');
      expect(sum.scorers).toHaveLength(1);
      expect(sum.scorers[0].team).toBe('away');
    });
  });

  describe('match summary & competition scorer attribution', () => {
    it('BUG: summary scorer ids use the squad player id (same as playerRatings and simulated matches)', () => {
      const s = newMatch();
      const striker = outfield(s, 'home')[9];
      scoreScriptedGoal(s, 'right', striker);
      const sum = buildMatchSummary(s);
      expect(sum.scorers).toHaveLength(1);
      expect(sum.playerRatings.some((r) => r.playerId === sum.scorers[0].playerId)).toBe(true);
      expect(sum.scorers[0].playerId).toBe(striker.data.id);
    });

    it('BUG: tournament golden boot: same player scoring at home and away is one entry with 2 goals', () => {
      const t = createTournament(TEAMS.find((x) => x.category === 'national')!.id, 16, 99);
      const [a, b] = t.groups['A'];
      // b plays away at a on matchday 1, and b is home in another group game
      const m1 = t.matches.find((m) => m.homeTeamId === a && m.awayTeamId === b)!;
      const m2 = t.matches.find((m) => m.homeTeamId === b && m.stage === 'group')!;
      expect(m1).toBeTruthy();
      expect(m2).toBeTruthy();
      const teamB = getTeamById(b);

      const s1 = createMatchState(getTeamById(a), teamB, settings(), 1);
      const st1 = outfield(s1, 'away')[9];
      scoreScriptedGoal(s1, 'left', st1);
      const s2 = createMatchState(teamB, getTeamById(m2.awayTeamId), settings(), 2);
      const st2 = s2.players.find((p) => p.team === 'home' && p.data.id === st1.data.id)!;
      expect(st2).toBeTruthy();
      scoreScriptedGoal(s2, 'right', st2);

      let next = applyTournamentResult(t, m1.id, buildMatchSummary(s1));
      next = applyTournamentResult(next, m2.id, buildMatchSummary(s2));
      const entries = Object.values(next.topScorers).filter((e) => e.name === st1.data.name);
      expect(entries).toHaveLength(1);
      expect(entries[0].goals).toBe(2);
      expect(entries[0].teamId).toBe(b);
    });

    it('BUG: tournament golden boot does not credit own goals to the defender', () => {
      const t = createTournament(TEAMS.find((x) => x.category === 'national')!.id, 16, 99);
      const [a, b] = t.groups['A'];
      const m1 = t.matches.find((m) => m.homeTeamId === a && m.awayTeamId === b)!;
      const s1 = createMatchState(getTeamById(a), getTeamById(b), settings(), 3);
      const defender = outfield(s1, 'away')[0];
      scoreScriptedGoal(s1, 'right', defender); // away own goal => home 1-0
      expect(s1.homeScore).toBe(1);
      const next = applyTournamentResult(t, m1.id, buildMatchSummary(s1));
      const credited = Object.values(next.topScorers).filter((e) => e.name === defender.data.name);
      expect(credited.reduce((n, e) => n + e.goals, 0)).toBe(0);
    });
  });

  describe('real stepMatch runs (goals through physics and AI)', () => {
    function runFullMatch(seed: number, controlSide: MatchSettings['controlSide'] = 'spectate'): MatchState {
      const s = createMatchState(TEAMS[seed % TEAMS.length], TEAMS[(seed * 7 + 3) % TEAMS.length] === TEAMS[seed % TEAMS.length] ? TEAMS[(seed + 1) % TEAMS.length] : TEAMS[(seed * 7 + 3) % TEAMS.length], settings({ halfLengthMinutes: 1, controlSide }), seed);
      for (let i = 0; i < 60000; i++) {
        if (s.phase === 'halftime') startSecondHalf(s);
        if (s.phase === 'fulltime') break;
        stepMatch(s, 0.05, createEmptyInput());
      }
      return s;
    }

    const seeds = [1, 2, 3, 5, 8, 13, 21, 34];
    const results = seeds.map((sd) => ({ seed: sd, s: runFullMatch(sd) }));

    it('every match reaches full time without NaN and with consistent goal bookkeeping', () => {
      let totalGoals = 0;
      for (const { s } of results) {
        expect(s.phase).toBe('fulltime');
        expect(Number.isFinite(s.ball.pos.x) && Number.isFinite(s.ball.pos.z)).toBe(true);
        for (const team of ['home', 'away'] as const) {
          const score = team === 'home' ? s.homeScore : s.awayScore;
          const evs = s.events.filter((e) => (e.type === 'goal' || e.type === 'own-goal') && e.team === team);
          expect(evs.length).toBe(score);
          const playerGoals = s.players.filter((p) => p.team === team).reduce((n, p) => n + p.stats.goals, 0);
          const normalGoals = evs.filter((e) => e.type === 'goal').length;
          expect(playerGoals).toBe(normalGoals);
          // a team's score can never be attributed to one of its own players as an own goal
          for (const e of evs.filter((x) => x.type === 'own-goal')) {
            expect(s.players.find((p) => p.id === e.playerId)?.team).not.toBe(team);
          }
        }
        const sum = buildMatchSummary(s);
        expect(sum.scorers.length).toBe(s.homeScore + s.awayScore);
        expect(sum.winner).toBe(s.homeScore > s.awayScore ? 'home' : s.awayScore > s.homeScore ? 'away' : 'draw');
        totalGoals += s.homeScore + s.awayScore;
      }
      // goal detection through physics actually happens in real AI play
      expect(totalGoals).toBeGreaterThan(0);
    });

    it('goal events carry valid minutes/periods and scorers that exist in the match', () => {
      for (const { s } of results) {
        for (const e of s.events.filter((x) => x.type === 'goal' || x.type === 'own-goal')) {
          expect(e.minute).toBeGreaterThanOrEqual(0);
          expect(e.minute).toBeLessThanOrEqual(90 + 6 + 1);
          expect([1, 2]).toContain(e.period);
          if (e.period === 2) expect(e.minute).toBeGreaterThanOrEqual(45);
          expect(s.players.some((p) => p.id === e.playerId)).toBe(true);
        }
      }
    });

    it('BUG: real AI matches credit assists for at least some of their goals', () => {
      const goals = results.reduce((n, { s }) => n + s.homeScore + s.awayScore, 0);
      const assists = results.reduce((n, { s }) => n + s.players.reduce((m, p) => m + p.stats.assists, 0), 0);
      expect(goals).toBeGreaterThanOrEqual(5);
      expect(assists).toBeGreaterThan(0);
      expect(assists).toBeLessThanOrEqual(goals);
    });

    it('a user-controlled match with goals and replays also completes', () => {
      const s = runFullMatch(77, 'home');
      expect(s.phase).toBe('fulltime');
      expect(s.events.filter((e) => e.type === 'goal' || e.type === 'own-goal').length).toBe(s.homeScore + s.awayScore);
    });
  });
});
