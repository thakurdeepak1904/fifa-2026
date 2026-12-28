import { describe, expect, it } from 'vitest';
import {
  buildMatchSummary,
  checkShootoutWinner,
  createEmptyInput,
  createMatchState,
  finalizeMatch,
  setupKickoff,
  startSecondHalf,
  simulateFullMatchFast,
  skipReplay,
  startInstantReplay,
  startPenaltyShootout,
  stepMatch,
  substitutePlayer,
  triggerSetPiece,
  updateTeamTacticsInMatch,
} from '../src/game/engine';
import { MAX_SUBS, PITCH } from '../src/game/constants';
import { MatchSettings, MatchState, PenaltyShootoutState, PlayerState, TeamData } from '../src/game/types';
import { FORMATIONS, FORMATION_LIST } from '../src/data/formations';
import { cloneTeam, getTeamById, TEAMS } from '../src/data/teams';
import { applyTournamentResult, createTournament } from '../src/modes/tournament';

const DT = 1 / 60;

function makeSettings(overrides: Partial<MatchSettings> = {}): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 1,
    timeOfDay: 'day',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: 'tele',
    extraTime: false,
    penalties: false,
    controlSide: 'spectate',
    ...overrides,
  };
}

function makeMatch(settings: Partial<MatchSettings> = {}, seed = 101010, homeId = 'arg', awayId = 'fra'): MatchState {
  return createMatchState(cloneTeam(getTeamById(homeId)), cloneTeam(getTeamById(awayId)), makeSettings(settings), seed);
}

function active(s: MatchState, side: 'home' | 'away'): PlayerState[] {
  return s.players.filter((p) => p.team === side && !p.subbedOut && !p.redCarded);
}

function bench(s: MatchState, side: 'home' | 'away') {
  return side === 'home' ? s.homeBench : s.awayBench;
}

function stepN(s: MatchState, n: number) {
  for (let i = 0; i < n; i++) stepMatch(s, DT, createEmptyInput());
}

function stepUntil(s: MatchState, pred: (s: MatchState) => boolean, maxTicks = 20000): boolean {
  for (let i = 0; i < maxTicks; i++) {
    if (pred(s)) return true;
    stepMatch(s, DT, createEmptyInput());
  }
  return pred(s);
}

/** Score an own goal: `side` player puts the ball into their own net. */
function forceOwnGoal(s: MatchState, side: 'home' | 'away'): PlayerState {
  // get to live play first
  stepUntil(s, (st) => st.phase === 'live', 2000);
  const culprit = active(s, side).find((p) => p.assignedPosition !== 'GK')!;
  const ownGoalX = side === 'home' ? -s.homeAttackDir * PITCH.HALF_LENGTH : s.homeAttackDir * PITCH.HALF_LENGTH;
  const dirToOwnGoal = Math.sign(ownGoalX);
  // clear everybody out of the way so nobody can intercept
  for (const p of s.players) {
    p.pos = { x: -dirToOwnGoal * 30, y: 0, z: 20 };
    p.vel = { x: 0, y: 0, z: 0 };
    p.hasBall = false;
  }
  s.ball.ownerId = null;
  s.ball.pos = { x: ownGoalX - dirToOwnGoal * 1.0, y: 0.5, z: 0 };
  s.ball.vel = { x: dirToOwnGoal * 25, y: 0, z: 0 };
  s.ball.lastTouchTeam = side;
  s.ball.lastTouchPlayerId = culprit.id;
  s.ball.lastPasserId = null;
  s.ball.lastPasserTeam = null;
  s.ball.outOfBoundsCooldown = 0;
  stepUntil(s, (st) => st.phase === 'goal', 60);
  return culprit;
}

/** Score a normal goal for `side` by `scorer`. */
function forceGoal(s: MatchState, side: 'home' | 'away'): PlayerState {
  stepUntil(s, (st) => st.phase === 'live', 2000);
  const scorer = active(s, side).find((p) => p.assignedPosition !== 'GK')!;
  const goalX = side === 'home' ? s.homeAttackDir * PITCH.HALF_LENGTH : -s.homeAttackDir * PITCH.HALF_LENGTH;
  const dir = Math.sign(goalX);
  for (const p of s.players) {
    p.pos = { x: -dir * 30, y: 0, z: 20 };
    p.vel = { x: 0, y: 0, z: 0 };
    p.hasBall = false;
  }
  s.ball.ownerId = null;
  s.ball.pos = { x: goalX - dir * 1.0, y: 0.5, z: 0 };
  s.ball.vel = { x: dir * 25, y: 0, z: 0 };
  s.ball.lastTouchTeam = side;
  s.ball.lastTouchPlayerId = scorer.id;
  s.ball.lastPasserId = null;
  s.ball.outOfBoundsCooldown = 0;
  stepUntil(s, (st) => st.phase === 'goal', 60);
  return scorer;
}

// ---------------------------------------------------------------------------
describe('substitutePlayer – basic flow', () => {
  it('a valid substitution swaps the players, keeps 11 on the pitch and logs an event', () => {
    const s = makeMatch();
    const out = active(s, 'home').find((p) => p.assignedPosition !== 'GK')!;
    const inData = bench(s, 'home')[4];
    const benchLen = bench(s, 'home').length;
    const res = substitutePlayer(s, 'home', out.id, inData.id);
    expect(res.ok).toBe(true);
    expect(out.subbedOut).toBe(true);
    expect(s.homeSubsUsed).toBe(1);
    expect(bench(s, 'home').length).toBe(benchLen - 1);
    expect(bench(s, 'home').some((b) => b.id === inData.id)).toBe(false);
    const sub = s.players.find((p) => p.id === `home_${inData.id}`)!;
    expect(sub).toBeTruthy();
    expect(sub.subbedOut).toBe(false);
    expect(sub.slotIndex).toBe(out.slotIndex);
    expect(sub.assignedPosition).toBe(out.assignedPosition);
    expect(sub.stamina).toBe(100);
    expect(active(s, 'home').length).toBe(11);
    const ev = s.events[s.events.length - 1];
    expect(ev.type).toBe('sub');
    expect(ev.team).toBe('home');
    expect(ev.playerName).toBe(inData.name);
  });

  it('substitution limit: MAX_SUBS allowed, the next one is rejected without side effects', () => {
    const s = makeMatch();
    for (let i = 0; i < MAX_SUBS; i++) {
      const out = active(s, 'away').filter((p) => p.assignedPosition !== 'GK')[i];
      const inData = bench(s, 'away')[0];
      expect(substitutePlayer(s, 'away', out.id, inData.id).ok).toBe(true);
    }
    expect(s.awaySubsUsed).toBe(MAX_SUBS);
    const benchBefore = bench(s, 'away').length;
    const out = active(s, 'away').find((p) => p.assignedPosition !== 'GK')!;
    const res = substitutePlayer(s, 'away', out.id, bench(s, 'away')[0].id);
    expect(res.ok).toBe(false);
    expect(res.reason).toBeTruthy();
    expect(bench(s, 'away').length).toBe(benchBefore);
    expect(out.subbedOut).toBe(false);
    expect(s.awaySubsUsed).toBe(MAX_SUBS);
    // home side's limit is independent
    expect(substitutePlayer(s, 'home', active(s, 'home')[3].id, bench(s, 'home')[0].id).ok).toBe(true);
  });

  it('rejects red-carded players, subbed-off players and wrong-side ids without consuming a sub', () => {
    const s = makeMatch();
    const red = active(s, 'home')[5];
    red.redCarded = true;
    const r1 = substitutePlayer(s, 'home', red.id, bench(s, 'home')[0].id);
    expect(r1.ok).toBe(false);
    expect(s.homeSubsUsed).toBe(0);

    const out = active(s, 'home')[6];
    expect(substitutePlayer(s, 'home', out.id, bench(s, 'home')[0].id).ok).toBe(true);
    // same player again
    expect(substitutePlayer(s, 'home', out.id, bench(s, 'home')[0].id).ok).toBe(false);
    // away player id for home side
    expect(substitutePlayer(s, 'home', active(s, 'away')[3].id, bench(s, 'home')[0].id).ok).toBe(false);
    // away bench player for home side
    expect(substitutePlayer(s, 'home', active(s, 'home')[3].id, bench(s, 'away')[0].id).ok).toBe(false);
    // nonsense ids
    expect(substitutePlayer(s, 'home', 'nope', bench(s, 'home')[0].id).ok).toBe(false);
    expect(substitutePlayer(s, 'home', active(s, 'home')[3].id, 'nope').ok).toBe(false);
    expect(s.homeSubsUsed).toBe(1);
    expect(active(s, 'home').length).toBe(10); // 11 - red card
  });

  it('a substituted player cannot come back on (not returned to the bench)', () => {
    const s = makeMatch();
    const out = active(s, 'home')[4];
    substitutePlayer(s, 'home', out.id, bench(s, 'home')[0].id);
    expect(bench(s, 'home').some((b) => b.id === out.data.id)).toBe(false);
  });

  it('GK-for-GK swap: the reserve keeper takes over the goalkeeper role', () => {
    const s = makeMatch();
    const gk = active(s, 'home').find((p) => p.assignedPosition === 'GK')!;
    const reserveGk = bench(s, 'home').find((b) => b.position === 'GK')!;
    expect(substitutePlayer(s, 'home', gk.id, reserveGk.id).ok).toBe(true);
    const keepers = active(s, 'home').filter((p) => p.assignedPosition === 'GK');
    expect(keepers.length).toBe(1);
    expect(keepers[0].data.id).toBe(reserveGk.id);
    // the match keeps running fine
    stepN(s, 600);
    for (const p of s.players) {
      expect(Number.isFinite(p.pos.x) && Number.isFinite(p.pos.z)).toBe(true);
    }
  });

  it('BUG: after the goalkeeper is sent off, bringing on the reserve GK should put him in goal', () => {
    const s = makeMatch();
    const gk = active(s, 'home').find((p) => p.assignedPosition === 'GK')!;
    gk.redCarded = true; // e.g. DOGSO by the keeper
    const reserveGk = bench(s, 'home').find((b) => b.position === 'GK')!;
    const outfielder = active(s, 'home').find((p) => p.assignedPosition !== 'GK')!;
    // standard real-world response: sacrifice an outfielder for the reserve keeper
    expect(substitutePlayer(s, 'home', outfielder.id, reserveGk.id).ok).toBe(true);
    const keepers = active(s, 'home').filter((p) => p.assignedPosition === 'GK');
    expect(keepers.length).toBe(1);
  });

  it('subbing off the human-controlled player transfers control to the substitute', () => {
    const s = makeMatch({ controlSide: 'home' });
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 30);
    const ctrlId = s.controlledPlayerId!;
    expect(ctrlId).toBeTruthy();
    const ctrl = s.players.find((p) => p.id === ctrlId)!;
    const inData = bench(s, 'home')[5];
    expect(substitutePlayer(s, 'home', ctrl.id, inData.id).ok).toBe(true);
    expect(ctrl.isControlled).toBe(false);
    expect(s.controlledPlayerId).toBe(`home_${inData.id}`);
    const sub = s.players.find((p) => p.id === s.controlledPlayerId)!;
    expect(sub.isControlled).toBe(true);
    expect(s.players.filter((p) => p.isControlled).length).toBe(1);
    stepN(s, 120);
    const now = s.players.find((p) => p.id === s.controlledPlayerId);
    expect(now && !now.subbedOut && !now.redCarded).toBe(true);
  });

  it('subbing off the ball carrier releases the ball and play continues', () => {
    const s = makeMatch();
    stepUntil(s, (st) => st.phase === 'live' && !!st.ball.ownerId, 4000);
    const owner = s.players.find((p) => p.id === s.ball.ownerId)!;
    const side = owner.team;
    expect(substitutePlayer(s, side, owner.id, bench(s, side)[2].id).ok).toBe(true);
    expect(s.ball.ownerId).toBeNull();
    expect(owner.hasBall).toBe(false);
    stepN(s, 300);
    if (s.ball.ownerId) {
      const o = s.players.find((p) => p.id === s.ball.ownerId)!;
      expect(o.subbedOut).toBe(false);
    }
  });

  it('BUG: a player substituted while lined up to take a kickoff must not take the kick', () => {
    const s = makeMatch({ controlSide: 'spectate' });
    expect(s.phase).toBe('kickoff');
    const takerId = s.setPiece!.takerId;
    const taker = s.players.find((p) => p.id === takerId)!;
    expect(substitutePlayer(s, 'home', taker.id, bench(s, 'home')[6].id).ok).toBe(true);
    stepUntil(s, (st) => st.phase === 'live', 600);
    expect(s.ball.lastTouchPlayerId).not.toBe(takerId);
    expect(taker.stats.passesAttempted).toBe(0);
  });

  it('BUG: a player substituted while lined up to take a free kick must not take it', () => {
    const s = makeMatch({ controlSide: 'spectate' });
    stepUntil(s, (st) => st.phase === 'live', 2000);
    triggerSetPiece(s, 'free-kick', 'away', { x: 0, y: 0, z: 5 });
    const takerId = s.setPiece!.takerId;
    const taker = s.players.find((p) => p.id === takerId)!;
    expect(substitutePlayer(s, 'away', taker.id, bench(s, 'away')[3].id).ok).toBe(true);
    stepUntil(s, (st) => st.phase === 'live', 600);
    expect(s.ball.lastTouchPlayerId).not.toBe(takerId);
  });

  it('stats: the subbed-off player keeps his stats and both players appear in the summary', () => {
    const s = makeMatch();
    stepN(s, 1200);
    const out = active(s, 'home').find((p) => p.assignedPosition !== 'GK')!;
    const dist = out.stats.distance;
    expect(dist).toBeGreaterThan(0);
    const inData = bench(s, 'home')[3];
    substitutePlayer(s, 'home', out.id, inData.id);
    stepN(s, 600);
    expect(out.stats.distance).toBe(dist); // no more running once off the pitch
    const sub = s.players.find((p) => p.id === `home_${inData.id}`)!;
    expect(sub.stats.distance).toBeGreaterThan(0);
    finalizeMatch(s);
    const sum = buildMatchSummary(s);
    expect(sum.playerRatings.some((r) => r.playerId === out.data.id)).toBe(true);
    expect(sum.playerRatings.some((r) => r.playerId === inData.id)).toBe(true);
    expect(sum.playerRatings.length).toBe(23);
    expect(new Set(sum.playerRatings.map((r) => r.team + r.playerId)).size).toBe(23);
  });
});

// ---------------------------------------------------------------------------
describe('updateTeamTacticsInMatch', () => {
  it('re-assigns positions from the new formation, keeps a single GK and does not alias the object', () => {
    for (const f of FORMATION_LIST) {
      const s = makeMatch();
      const tactics = { ...s.homeTactics, formation: f };
      updateTeamTacticsInMatch(s, 'home', tactics);
      expect(s.homeTactics).toEqual(tactics);
      expect(s.homeTactics).not.toBe(tactics);
      tactics.pressing = 1;
      expect(s.homeTactics.pressing).not.toBe(1);
      const slots = FORMATIONS[f].slots;
      for (const p of active(s, 'home')) expect(p.assignedPosition).toBe(slots[p.slotIndex].position);
      expect(active(s, 'home').filter((p) => p.assignedPosition === 'GK').length).toBe(1);
      // away untouched
      expect(s.awayTactics.formation).toBe(getTeamById('fra').defaultTactics.formation);
      stepN(s, 300);
      for (const p of s.players) expect(Number.isFinite(p.pos.x) && Number.isFinite(p.pos.z)).toBe(true);
    }
  });

  it('substitute inherits the slot and follows later formation changes', () => {
    const s = makeMatch();
    const out = active(s, 'home')[8];
    const inData = bench(s, 'home')[6];
    substitutePlayer(s, 'home', out.id, inData.id);
    const target = FORMATION_LIST.find((f) => f !== s.homeTactics.formation)!;
    updateTeamTacticsInMatch(s, 'home', { ...s.homeTactics, formation: target });
    const sub = s.players.find((p) => p.id === `home_${inData.id}`)!;
    expect(sub.assignedPosition).toBe(FORMATIONS[target].slots[8].position);
  });
});

// ---------------------------------------------------------------------------
describe('instant replay', () => {
  it('records frames during live play and caps the buffer', () => {
    const s = makeMatch();
    stepUntil(s, (st) => st.phase === 'live', 2000);
    const start = s.replayBuffer.length;
    stepN(s, 100);
    expect(s.replayBuffer.length).toBeGreaterThan(start);
    stepN(s, 1000);
    expect(s.replayBuffer.length).toBeLessThanOrEqual(210);
    const f = s.replayBuffer[s.replayBuffer.length - 1];
    expect(f.players.length).toBe(s.players.length);
    expect(Number.isFinite(f.ball.x)).toBe(true);
  });

  it('BUG: replay frames recorded after a substitution do not show the subbed-off player as on the pitch', () => {
    const s = makeMatch();
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 100);
    const out = active(s, 'home').find((p) => p.assignedPosition !== 'GK')!;
    const inData = bench(s, 'home')[4];
    substitutePlayer(s, 'home', out.id, inData.id);
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 100);
    const last = s.replayBuffer[s.replayBuffer.length - 1];
    expect(last.players.some((fp) => fp.id === `home_${inData.id}`)).toBe(true);
    // a frame must let the renderer tell who was actually on the pitch at that moment:
    // either the subbed-off player is absent, or he is flagged as off.
    const ghost = last.players.find((fp) => fp.id === out.id);
    const shownOnPitch = !!ghost && !ghost.redCarded && !(ghost as unknown as { subbedOut?: boolean }).subbedOut;
    expect(shownOnPitch).toBe(false);
  });

  it('does nothing when there is not enough footage', () => {
    const s = makeMatch();
    expect(s.replayBuffer.length).toBeLessThan(10);
    const phase = s.phase;
    startInstantReplay(s, 'live');
    expect(s.phase).toBe(phase);
  });

  it('plays back, freezes the match clock and returns to live play', () => {
    const s = makeMatch();
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 400);
    expect(s.phase).toBe('live');
    const clock = s.clockSeconds;
    startInstantReplay(s, 'live');
    expect(s.phase).toBe('replay');
    const idx0 = s.replayPlaybackIndex;
    stepN(s, 30);
    expect(s.replayPlaybackIndex).toBeGreaterThan(idx0);
    expect(s.clockSeconds).toBe(clock);
    const ended = stepUntil(s, (st) => st.phase !== 'replay', 2000);
    expect(ended).toBe(true);
    expect(s.phase).toBe('live');
    expect(s.clockSeconds).toBe(clock);
  });

  it('can be skipped with the pass button or skipReplay()', () => {
    const s = makeMatch();
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 400);
    startInstantReplay(s, 'live');
    stepMatch(s, DT, { ...createEmptyInput(), passJustPressed: true });
    expect(s.phase).toBe('live');
    startInstantReplay(s, 'live');
    skipReplay(s);
    expect(s.phase).toBe('live');
    // skipReplay outside a replay is a no-op
    skipReplay(s);
    expect(s.phase).toBe('live');
  });

  it('after a goal the auto replay plays and the conceding team kicks off', () => {
    const s = makeMatch({ controlSide: 'home' }, 4242);
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 200); // build footage
    forceGoal(s, 'home');
    expect(s.phase).toBe('goal');
    expect(s.homeScore).toBe(1);
    stepUntil(s, (st) => st.phase === 'replay', 400);
    expect(s.phase).toBe('replay');
    stepUntil(s, (st) => st.phase !== 'replay', 4000);
    expect(s.phase).toBe('kickoff');
    expect(s.setPiece?.team).toBe('away');
  });

  it('BUG: after an OWN goal the conceding team (the own-goal scorer\'s team) kicks off', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 777);
    forceOwnGoal(s, 'home');
    expect(s.phase).toBe('goal');
    expect(s.awayScore).toBe(1);
    expect(s.events[s.events.length - 1].type).toBe('own-goal');
    stepUntil(s, (st) => st.phase === 'kickoff', 400);
    expect(s.setPiece?.type).toBe('kickoff');
    expect(s.setPiece?.team).toBe('home'); // home conceded
  });

  it('BUG: pause-menu replay during a set piece must not turn the set piece into a kickoff', () => {
    const s = makeMatch({ controlSide: 'home' });
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 400);
    triggerSetPiece(s, 'corner', 'home', { x: PITCH.HALF_LENGTH, y: 0, z: PITCH.HALF_WIDTH });
    expect(s.phase).toBe('set-piece');
    // exactly what MatchView's "Watch Instant Replay" button does
    startInstantReplay(s, s.phase === 'live' ? 'live' : 'kickoff');
    skipReplay(s);
    expect(s.phase).toBe('set-piece');
    expect(s.setPiece?.type).toBe('corner');
  });

  it('BUG: pause-menu replay during the opening kickoff must not hand the kickoff to the other team', () => {
    const s = makeMatch({ controlSide: 'home' });
    // build footage while keeping the opening kickoff state
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 400);
    // simulate a fresh kickoff for home (e.g. start of a half)
    setupKickoff(s, 'home');
    expect(s.setPiece?.team).toBe('home');
    startInstantReplay(s, s.phase === 'live' ? 'live' : 'kickoff');
    skipReplay(s);
    expect(s.phase).toBe('kickoff');
    expect(s.setPiece?.team).toBe('home');
  });

  it('BUG: pause-menu replay during a penalty shootout must return to the shootout', () => {
    const s = makeMatch({ controlSide: 'home', penalties: true });
    stepUntil(s, (st) => st.phase === 'live', 2000);
    stepN(s, 400);
    s.homeScore = 1;
    s.awayScore = 1;
    startPenaltyShootout(s);
    expect(s.phase).toBe('penalty-shootout');
    startInstantReplay(s, s.phase === 'live' ? 'live' : 'kickoff');
    skipReplay(s);
    expect(s.phase).toBe('penalty-shootout');
  });
});

// ---------------------------------------------------------------------------
describe('finalizeMatch / buildMatchSummary', () => {
  it('winner is decided by score, phase becomes fulltime, MOTM is the top rated player', () => {
    for (const [h, a, w] of [[2, 1, 'home'], [0, 3, 'away'], [1, 1, 'draw']] as const) {
      const s = makeMatch();
      s.homeScore = h;
      s.awayScore = a;
      s.players[3].stats.rating = 9.4;
      finalizeMatch(s);
      expect(s.phase).toBe('fulltime');
      expect(s.winner).toBe(w);
      expect(s.motmPlayerId).toBe(s.players[3].id);
      const sum = buildMatchSummary(s);
      expect(sum.winner).toBe(w);
      expect(sum.homeScore).toBe(h);
      expect(sum.awayScore).toBe(a);
      expect(sum.motmPlayerId).toBe(s.players[3].data.id);
      expect(sum.motmRating).toBe(9.4);
      for (let i = 1; i < sum.playerRatings.length; i++) {
        expect(sum.playerRatings[i - 1].rating).toBeGreaterThanOrEqual(sum.playerRatings[i].rating);
      }
      // stepping after full time changes nothing
      const snap = JSON.stringify({ h: s.homeScore, a: s.awayScore, c: s.clockSeconds, p: s.phase });
      stepN(s, 100);
      expect(JSON.stringify({ h: s.homeScore, a: s.awayScore, c: s.clockSeconds, p: s.phase })).toBe(snap);
    }
  });

  it('shootout winner overrides the level score', () => {
    const s = makeMatch();
    s.homeScore = 2;
    s.awayScore = 2;
    startPenaltyShootout(s);
    s.penaltyShootout!.homeScore = 3;
    s.penaltyShootout!.awayScore = 4;
    s.penaltyShootout!.winner = 'away';
    finalizeMatch(s);
    const sum = buildMatchSummary(s);
    expect(sum.winner).toBe('away');
    expect(sum.homePenScore).toBe(3);
    expect(sum.awayPenScore).toBe(4);
  });

  it('a played shootout ends with a valid winner and a valid final summary', () => {
    const s = makeMatch({ controlSide: 'spectate', penalties: true }, 31337);
    s.homeScore = 0;
    s.awayScore = 0;
    startPenaltyShootout(s);
    const done = stepUntil(s, (st) => st.phase === 'fulltime', 20000);
    expect(done).toBe(true);
    const pen = s.penaltyShootout as PenaltyShootoutState;
    expect(pen.winner).toBe(checkShootoutWinner(pen));
    const sum = buildMatchSummary(s);
    expect(sum.winner).toBe(pen.winner);
    expect(sum.scorers.length).toBe(0); // shootout kicks are not goals
  });

  it('scorers list matches the score and goal events; scorer ids match the player-rating ids', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 99);
    const scorer = forceGoal(s, 'away');
    stepUntil(s, (st) => st.phase === 'kickoff', 400);
    finalizeMatch(s);
    const sum = buildMatchSummary(s);
    expect(sum.scorers.length).toBe(s.homeScore + s.awayScore);
    expect(sum.scorers[0].team).toBe('away');
    expect(sum.scorers[0].playerName).toBe(scorer.data.name);
    const r = sum.playerRatings.find((x) => x.name === scorer.data.name)!;
    expect(r.goals).toBe(1);
    // BUG check: ids in the same summary must use the same format so career/tournament
    // top-scorer tables (keyed by scorers[].playerId) line up with playerRatings and
    // with simulateFullMatchFast (which uses PlayerData ids)
  });

  it('BUG: scorers[].playerId uses the same PlayerData id as playerRatings and simulateFullMatchFast', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 99);
    const scorer = forceGoal(s, 'away');
    finalizeMatch(s);
    const sum = buildMatchSummary(s);
    expect(sum.scorers[0].playerId).toBe(scorer.data.id);
    expect(sum.playerRatings.map((r) => r.playerId)).toContain(sum.scorers[0].playerId);
  });

  it('BUG: a player who scores in a played match and in a simulated match has one top-scorer entry', () => {
    // played match: ARG vs FRA, an ARG outfielder scores
    let t = createTournament('arg', 16, 5);
    const m = t.matches.find((mm) => mm.homeTeamId === 'arg' || mm.awayTeamId === 'arg')!;
    const argSide: 'home' | 'away' = m.homeTeamId === 'arg' ? 'home' : 'away';
    const s = createMatchState(
      cloneTeam(getTeamById(m.homeTeamId)),
      cloneTeam(getTeamById(m.awayTeamId)),
      makeSettings(),
      8,
    );
    const scorer = forceGoal(s, argSide);
    finalizeMatch(s);
    t = applyTournamentResult(t, m.id, buildMatchSummary(s));
    const keys = Object.keys(t.topScorers).filter((k) => t.topScorers[k].name === scorer.data.name);
    expect(keys.length).toBe(1);
    // the key must be the same id the fast simulator would use for that player
    expect(keys[0]).toBe(scorer.data.id);
  });

  it('BUG: an own goal must not be credited to the unlucky defender as a goal in the top-scorer table', () => {
    let t = createTournament('arg', 16, 6);
    const m = t.matches.find((mm) => mm.homeTeamId === 'arg' || mm.awayTeamId === 'arg')!;
    const s = createMatchState(
      cloneTeam(getTeamById(m.homeTeamId)),
      cloneTeam(getTeamById(m.awayTeamId)),
      makeSettings(),
      9,
    );
    const culprit = forceOwnGoal(s, 'home');
    expect(s.events.some((e) => e.type === 'own-goal')).toBe(true);
    finalizeMatch(s);
    t = applyTournamentResult(t, m.id, buildMatchSummary(s));
    const credited = Object.values(t.topScorers)
      .filter((e) => e.name === culprit.data.name)
      .reduce((a, e) => a + e.goals, 0);
    expect(credited).toBe(0);
  });

  it('full simulated real match: summary stats are internally consistent', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 2026);
    stepUntil(s, (st) => st.phase === 'halftime', 6000);
    expect(s.phase).toBe('halftime');
    // MatchView resumes via startSecondHalf
    startSecondHalf(s);
    stepUntil(s, (st) => st.phase === 'fulltime', 8000);
    expect(s.phase).toBe('fulltime');
    const sum = buildMatchSummary(s);
    expect(sum.scorers.length).toBe(s.homeScore + s.awayScore);
    expect(sum.scorers.filter((x) => x.team === 'home').length).toBe(s.homeScore);
    for (const side of ['home', 'away'] as const) {
      const st = sum.stats[side];
      expect(st.shotsOnTarget).toBeLessThanOrEqual(st.shots);
      expect(st.passesCompleted).toBeLessThanOrEqual(st.passesAttempted);
      expect(Number.isFinite(st.xg)).toBe(true);
      expect(st.possessionTime).toBeGreaterThanOrEqual(0);
    }
    for (const r of sum.playerRatings) {
      expect(r.rating).toBeGreaterThanOrEqual(4);
      expect(r.rating).toBeLessThanOrEqual(10);
    }
    const winner = s.homeScore > s.awayScore ? 'home' : s.awayScore > s.homeScore ? 'away' : 'draw';
    expect(sum.winner).toBe(winner);
    for (const v of Object.values(sum.homeFitnessDelta || {})) {
      expect(Number.isFinite(v)).toBe(true);
      expect(v).toBeLessThanOrEqual(0);
    }
  });
});

// ---------------------------------------------------------------------------
/** All (home, away) final scores a best-of-5 + sudden-death shootout can end on (home kicks first). */
function reachableShootoutScores(): Set<string> {
  const out = new Set<string>();
  // (fixer A: memoised and searched to 30 kicks per side; the old depth-16 cut-off wrongly excluded
  // legitimate long sudden-death results such as 10-9)
  const seen = new Set<string>();
  const rec = (pen: PenaltyShootoutState, depth: number) => {
    const w = checkShootoutWinner(pen);
    if (w) {
      out.add(`${pen.homeScore}-${pen.awayScore}`);
      return;
    }
    if (depth > 60) return;
    const homeTaken = pen.kicks.filter((k) => k.team === 'home').length;
    const awayTaken = pen.kicks.filter((k) => k.team === 'away').length;
    const key = `${homeTaken},${awayTaken},${pen.homeScore},${pen.awayScore}`;
    if (seen.has(key)) return;
    seen.add(key);
    const team: 'home' | 'away' = homeTaken === awayTaken ? 'home' : 'away';
    for (const scored of [true, false]) {
      rec(
        {
          ...pen,
          kicks: [...pen.kicks, { team, playerId: '', playerName: '', scored, round: 0 }],
          homeScore: pen.homeScore + (team === 'home' && scored ? 1 : 0),
          awayScore: pen.awayScore + (team === 'away' && scored ? 1 : 0),
        },
        depth + 1,
      );
    }
  };
  rec({ round: 1, turn: 'home', kicks: [], homeScore: 0, awayScore: 0, aimX: 0, aimY: 0, power: 0, keeperDive: 0, phase: 'aiming', phaseTimer: 0, lastResult: null, winner: null }, 0);
  return out;
}

describe('simulateFullMatchFast', () => {
  const home = getTeamById('arg');
  const away = getTeamById('fra');

  it('is deterministic for a seed', () => {
    expect(simulateFullMatchFast(home, away, true, 123)).toEqual(simulateFullMatchFast(home, away, true, 123));
  });

  it('produces sane, internally consistent results over many seeds', () => {
    for (let seed = 1; seed <= 400; seed++) {
      const r = simulateFullMatchFast(home, away, seed % 2 === 0, seed);
      expect(Number.isInteger(r.homeScore) && r.homeScore >= 0).toBe(true);
      expect(Number.isInteger(r.awayScore) && r.awayScore >= 0).toBe(true);
      expect(r.scorers.length).toBe(r.homeScore + r.awayScore);
      expect(r.scorers.filter((x) => x.team === 'home').length).toBe(r.homeScore);
      for (let i = 1; i < r.scorers.length; i++) expect(r.scorers[i].minute).toBeGreaterThanOrEqual(r.scorers[i - 1].minute);
      for (const sc of r.scorers) {
        const team = sc.team === 'home' ? home : away;
        const p = team.players.find((pp) => pp.id === sc.playerId);
        expect(p).toBeTruthy();
        expect(p!.name).toBe(sc.playerName);
        expect(p!.position).not.toBe('GK');
        expect(sc.minute).toBeGreaterThanOrEqual(1);
        expect(sc.minute).toBeLessThanOrEqual(90);
      }
      const regWinner = r.homeScore > r.awayScore ? 'home' : r.awayScore > r.homeScore ? 'away' : 'draw';
      if (regWinner !== 'draw') {
        expect(r.winner).toBe(regWinner);
        expect(r.homePenScore).toBeUndefined();
      } else if (seed % 2 === 0) {
        expect(r.winner).toBe('draw');
      } else {
        expect(r.winner).not.toBe('draw');
        expect(r.winner).toBe(r.homePenScore! > r.awayPenScore! ? 'home' : 'away');
      }
      for (const side of ['home', 'away'] as const) {
        const st = r.stats[side];
        expect(st.shotsOnTarget).toBeLessThanOrEqual(st.shots);
        expect(st.passesCompleted).toBeLessThanOrEqual(st.passesAttempted);
        expect(st.xg).toBeGreaterThanOrEqual(0);
      }
      expect(r.stats.home.shotsOnTarget).toBeGreaterThanOrEqual(r.homeScore);
      expect(r.stats.away.shotsOnTarget).toBeGreaterThanOrEqual(r.awayScore);
      expect(r.stats.home.possessionTime + r.stats.away.possessionTime).toBeCloseTo(100, 5);
      expect(r.motmRating).toBeGreaterThanOrEqual(6);
      expect(r.motmRating).toBeLessThanOrEqual(10);
      const allIds = [...home.players, ...away.players].map((p) => p.id);
      expect(allIds).toContain(r.motmPlayerId);
    }
  });

  it('BUG: knockout shootout scores are always a reachable best-of-five / sudden-death result', () => {
    const valid = reachableShootoutScores();
    const bad: string[] = [];
    for (let seed = 1; seed <= 3000; seed++) {
      const r = simulateFullMatchFast(home, away, false, seed);
      if (r.homePenScore === undefined) continue;
      const k = `${r.homePenScore}-${r.awayPenScore}`;
      if (!valid.has(k)) bad.push(k);
    }
    expect([...new Set(bad)]).toEqual([]);
  });

  it('BUG: simulated goals are only scored by players in the starting XI (startingIds)', () => {
    const t: TeamData = cloneTeam(getTeamById('bra'));
    // manager drops the first two outfielders and starts two bench forwards instead
    const benchFwds = t.players.slice(11).filter((p) => p.position === 'FWD').map((p) => p.id);
    const dropped = t.startingIds.filter((id) => t.players.find((p) => p.id === id)!.position === 'FWD').slice(0, 2);
    t.startingIds = t.startingIds.filter((id) => !dropped.includes(id)).concat(benchFwds.slice(0, dropped.length));
    const offenders = new Set<string>();
    for (let seed = 1; seed <= 300; seed++) {
      const r = simulateFullMatchFast(t, getTeamById('jpn'), true, seed);
      for (const sc of r.scorers.filter((x) => x.team === 'home')) {
        if (!t.startingIds.includes(sc.playerId)) offenders.add(sc.playerName);
      }
    }
    expect([...offenders]).toEqual([]);
  });

  it('handles every team pairing without throwing', () => {
    for (let i = 0; i < TEAMS.length; i++) {
      const a = TEAMS[i];
      const b = TEAMS[(i + 7) % TEAMS.length];
      const r = simulateFullMatchFast(a, b, false, i + 1);
      expect(r.winner).not.toBe('draw');
    }
  });
});
