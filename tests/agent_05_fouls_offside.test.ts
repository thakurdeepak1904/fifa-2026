/**
 * Agent 05 — tackles, fouls, cards, in-match penalties and offside (src/game/engine.ts).
 * attemptTackle / issueFoul / captureOffsideSnapshot are private, so everything is driven
 * through the public API: createMatchState + stepMatch (human input) and kickBall.
 * All randomness comes from the match's seeded RNG (state.rngState), so every test is deterministic.
 */
import { describe, it, expect } from 'vitest';
import { createMatchState, createEmptyInput, stepMatch, kickBall, getAttackDir, startSecondHalf } from '../src/game/engine';
import { PITCH } from '../src/game/constants';
import type { ControlInput, MatchSettings, MatchState, PlayerState } from '../src/game/types';
import { cloneTeam, getTeamById } from '../src/data/teams';

const DT = 1 / 60;
const BOX_EDGE = PITCH.HALF_LENGTH - PITCH.PENALTY_BOX_DEPTH; // 36
const PEN_SPOT = PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST; // 41.5

function makeSettings(o: Partial<MatchSettings> = {}): MatchSettings {
  return { difficulty: 'professional', halfLengthMinutes: 4, timeOfDay: 'day', weather: 'clear', stadiumId: 'metlife', camera: 'tele', extraTime: false, penalties: false, controlSide: 'home', ...o };
}
function makeMatch(o: Partial<MatchSettings> = {}, seed = 4242): MatchState {
  return createMatchState(cloneTeam(getTeamById('arg')), cloneTeam(getTeamById('fra')), makeSettings(o), seed);
}
const active = (s: MatchState, t?: 'home' | 'away') => s.players.filter((p) => !p.redCarded && !p.subbedOut && (!t || p.team === t));
const outfield = (s: MatchState, t: 'home' | 'away') => active(s, t).filter((p) => p.assignedPosition !== 'GK');
const gk = (s: MatchState, t: 'home' | 'away') => active(s, t).find((p) => p.assignedPosition === 'GK')!;
const input = (o: Partial<ControlInput> = {}): ControlInput => ({ ...createEmptyInput(), ...o });
const finite = (s: MatchState) =>
  [s.ball.pos.x, s.ball.pos.y, s.ball.pos.z, s.ball.vel.x, s.ball.vel.y, s.ball.vel.z, ...s.players.flatMap((p) => [p.pos.x, p.pos.z, p.vel.x, p.vel.z, p.stamina])].every(Number.isFinite);

function goLive(s: MatchState) {
  s.phase = 'live';
  s.setPiece = null;
  for (const p of s.players) {
    p.vel = { x: 0, y: 0, z: 0 }; p.action = 'idle'; p.actionTimer = 0; p.stunTimer = 0;
    p.kickCooldown = 0; p.tackleCooldown = 0; p.hasBall = false; p.isControlled = false;
  }
  s.controlledPlayerId = null;
  s.ball.ownerId = null;
  s.ball.vel = { x: 0, y: 0, z: 0 };
  s.ball.offsideSnapshot = {};
  s.ball.lastPasserId = null;
  s.ball.lastPasserTeam = null;
}
function control(s: MatchState, p: PlayerState) {
  for (const q of s.players) q.isControlled = false;
  p.isControlled = true;
  s.controlledPlayerId = p.id;
}
function own(s: MatchState, p: PlayerState) {
  for (const q of s.players) q.hasBall = false;
  s.ball.ownerId = p.id;
  p.hasBall = true;
  s.ball.pos = { x: p.pos.x + Math.cos(p.facing) * 0.62, y: PITCH.BALL_RADIUS, z: p.pos.z + Math.sin(p.facing) * 0.62 };
  s.ball.vel = { x: 0, y: 0, z: 0 };
  s.ball.lastTouchTeam = p.team;
  s.ball.lastTouchPlayerId = p.id;
}
/** Park every player away from the action, each team in its own half, keepers on their lines. */
function park(s: MatchState) {
  active(s).forEach((p, i) => {
    const dir = getAttackDir(s, p.team);
    p.pos = { x: -dir * 30, y: 0, z: -30 + (i % 11) * 6 };
  });
  gk(s, 'home').pos = { x: -getAttackDir(s, 'home') * 51, y: 0, z: 0 };
  gk(s, 'away').pos = { x: -getAttackDir(s, 'away') * 51, y: 0, z: 0 };
}
function setSecondHalf(s: MatchState) {
  s.period = 2;
  s.homeAttackDir = -1;
  s.clockSeconds = 50 * 60;
  s.matchMinute = 50;
}

interface DuelOpts {
  /** victim position expressed in the victim's attacking frame: ax = distance up-pitch toward the goal it attacks */
  ax: number;
  z: number;
  slide?: boolean;
  secondHalf?: boolean;
  /** which side the human tackler plays for (victim is the other side) */
  tacklerSide?: 'home' | 'away';
  prep?: (s: MatchState, tackler: PlayerState, victim: PlayerState) => void;
}
/** Human tackler challenges an AI ball carrier; returns the state right after the one tick with the tackle. */
function duel(rng: number, o: DuelOpts) {
  const tSide = o.tacklerSide ?? 'home';
  const vSide = tSide === 'home' ? 'away' : 'home';
  const s = makeMatch({ controlSide: tSide }, 777);
  if (o.secondHalf) setSecondHalf(s);
  goLive(s);
  park(s);
  const vDir = getAttackDir(s, vSide);
  const victim = outfield(s, vSide)[8];
  const tackler = outfield(s, tSide)[2];
  victim.pos = { x: o.ax * vDir, y: 0, z: o.z };
  victim.facing = vDir === 1 ? 0 : Math.PI;
  tackler.pos = { x: victim.pos.x + vDir * 1.0, y: 0, z: o.z }; // goal-side of the attacker
  tackler.facing = Math.atan2(victim.pos.z - tackler.pos.z, victim.pos.x - tackler.pos.x);
  // weak tackler vs great dribbler => plenty of fouls in the RNG space
  tackler.data = { ...tackler.data, attributes: { ...tackler.data.attributes, defending: 30 } };
  victim.data = { ...victim.data, attributes: { ...victim.data.attributes, dribbling: 99 } };
  control(s, tackler);
  own(s, victim);
  o.prep?.(s, tackler, victim);
  s.rngState = rng;
  stepMatch(s, DT, o.slide ? input({ throughJustPressed: true }) : input({ passJustPressed: true }));
  return { s, tackler, victim };
}
function findDuel(o: DuelOpts, pred: (r: ReturnType<typeof duel>) => boolean) {
  for (let rng = 1; rng < 3000; rng++) {
    const r = duel(rng, o);
    if (pred(r)) return r;
  }
  throw new Error('no RNG seed produced the requested outcome');
}
const isFoul = (r: ReturnType<typeof duel>) => r.tackler.stats.fouls === 1;

function runUntil(s: MatchState, pred: () => boolean, maxTicks = 600, inp?: () => ControlInput) {
  for (let i = 0; i < maxTicks; i++) {
    stepMatch(s, DT, inp ? inp() : createEmptyInput());
    if (pred()) return i;
  }
  return -1;
}

// ---------------------------------------------------------------------------------------------
describe('Agent 05 — tackles & fouls', () => {
  it('a clean standing tackle wins the ball, stuns the carrier and keeps play live', () => {
    const r = findDuel({ ax: 10, z: 0 }, (r) => r.tackler.stats.tacklesWon === 1);
    expect(r.s.phase).toBe('live');
    expect(r.s.ball.ownerId).toBe(r.tackler.id);
    expect(r.tackler.hasBall).toBe(true);
    expect(r.victim.hasBall).toBe(false);
    expect(r.victim.stunTimer).toBeGreaterThan(0);
    expect(r.s.stats.home.fouls).toBe(0);
    expect(r.s.setPiece).toBeNull();
  });

  it('a foul in midfield gives the fouled team a free kick at the spot of the foul and counts the foul', () => {
    const r = findDuel({ ax: 5, z: 8 }, isFoul);
    expect(r.s.phase).toBe('set-piece');
    expect(r.s.setPiece?.type).toBe('free-kick');
    expect(r.s.setPiece?.team).toBe('away');
    expect(r.s.setPiece!.pos.x).toBeCloseTo(r.victim.pos.x, 0);
    expect(r.s.setPiece!.pos.z).toBeCloseTo(8, 0);
    expect(r.s.stats.home.fouls).toBe(1);
    expect(r.s.stats.away.fouls).toBe(0);
    expect(r.victim.action).toBe('fall');
    // every defender (incl. the fouler) is at least ~9.15 m from the ball, except a wall that is exactly 9.15
    for (const p of active(r.s, 'home')) {
      expect(Math.hypot(p.pos.x - r.s.setPiece!.pos.x, p.pos.z - r.s.setPiece!.pos.z)).toBeGreaterThanOrEqual(PITCH.FREE_KICK_WALL_DIST - 0.9);
    }
  });

  it('a foul inside the defending penalty area is a penalty kick from the correct spot', () => {
    const r = findDuel({ ax: 45, z: 6 }, isFoul);
    expect(r.s.setPiece?.type).toBe('penalty');
    expect(r.s.setPiece?.team).toBe('away');
    const dir = getAttackDir(r.s, 'away');
    expect(r.s.ball.pos.x).toBeCloseTo(dir * PEN_SPOT, 3);
    expect(r.s.ball.pos.z).toBeCloseTo(0, 5);
    // defending keeper is on the goal line, everyone else outside the box apart from the taker
    const keeper = gk(r.s, 'home');
    expect(Math.abs(keeper.pos.x)).toBeGreaterThan(PITCH.HALF_LENGTH - 1);
    const taker = r.s.players.find((p) => p.id === r.s.setPiece!.takerId)!;
    expect(taker.team).toBe('away');
    for (const p of active(r.s)) {
      if (p.id === taker.id || p.assignedPosition === 'GK') continue;
      expect(Math.abs(p.pos.x)).toBeLessThan(BOX_EDGE + 0.01);
    }
  });

  it('a foul just outside the area (17 m) is a free kick, not a penalty', () => {
    const r = findDuel({ ax: BOX_EDGE - 1, z: 0 }, isFoul);
    expect(r.s.setPiece?.type).toBe('free-kick');
  });

  it('a foul level with the box but outside its width is a free kick', () => {
    const r = findDuel({ ax: 45, z: PITCH.PENALTY_BOX_HALF_WIDTH + 2 }, isFoul);
    expect(r.s.setPiece?.type).toBe('free-kick');
  });

  it('after the teams change ends, the penalty area is still judged on the defending side', () => {
    const r = findDuel({ ax: 45, z: -4, secondHalf: true }, isFoul);
    expect(getAttackDir(r.s, 'away')).toBe(1);
    expect(r.s.setPiece?.type).toBe('penalty');
    expect(r.s.ball.pos.x).toBeCloseTo(PEN_SPOT, 3);
  });

  it('works for the away side tackling too (home attacker fouled in the away box = home penalty)', () => {
    const r = findDuel({ ax: 47, z: 3, tacklerSide: 'away' }, isFoul);
    expect(r.s.setPiece?.type).toBe('penalty');
    expect(r.s.setPiece?.team).toBe('home');
    expect(r.s.ball.pos.x).toBeCloseTo(getAttackDir(r.s, 'home') * PEN_SPOT, 3);
  });

  it('an attacker fouling a defender inside the defender\'s own box gives a free kick to the defenders, not a penalty', () => {
    // home tackler is an attacker here: the victim (away) is deep in its OWN half/box
    const r = findDuel({ ax: -45, z: 0 }, isFoul);
    expect(r.s.setPiece?.type).toBe('free-kick');
    expect(r.s.setPiece?.team).toBe('away');
  });

  it('a yellow card is recorded on the player, the team stats and the event log', () => {
    const r = findDuel({ ax: 5, z: 0, slide: true }, (r) => isFoul(r) && r.tackler.yellowCards === 1 && !r.tackler.redCarded);
    expect(r.tackler.stats.yellowCards).toBe(1);
    expect(r.s.stats.home.yellowCards).toBe(1);
    const ev = r.s.events.filter((e) => e.type === 'yellow');
    expect(ev).toHaveLength(1);
    expect(ev[0].playerId).toBe(r.tackler.id);
    expect(ev[0].team).toBe('home');
    expect(active(r.s, 'home')).toHaveLength(11);
  });

  it('a second yellow sends the player off and the team is down to 10', () => {
    const r = findDuel(
      { ax: 5, z: 0, slide: true, prep: (_s, t) => { t.yellowCards = 1; t.stats.yellowCards = 1; } },
      (r) => r.tackler.yellowCards === 2,
    );
    expect(r.tackler.redCarded).toBe(true);
    expect(r.tackler.stats.redCards).toBe(1);
    expect(r.s.stats.home.redCards).toBe(1);
    expect(active(r.s, 'home')).toHaveLength(10);
    const red = r.s.events.filter((e) => e.type === 'red');
    expect(red).toHaveLength(1);
    expect(red[0].detail).toBe('Second Yellow');
    expect(r.s.commentary.some((c) => /Down to 10 men/.test(c.text))).toBe(true);
  });

  it('a straight red removes the player from play for good; play resumes and control moves to a valid player', () => {
    const r = findDuel({ ax: 5, z: 0, slide: true }, (r) => r.tackler.redCarded && r.tackler.yellowCards === 0);
    const { s, tackler } = r;
    expect(s.events.some((e) => e.type === 'red' && e.detail === 'Straight Red' && e.playerId === tackler.id)).toBe(true);
    expect(active(s, 'home')).toHaveLength(10);
    expect(active(s, 'away')).toHaveLength(11);
    let everHadBall = false;
    for (let i = 0; i < 900; i++) {
      stepMatch(s, DT, createEmptyInput());
      if (s.phase === 'halftime') startSecondHalf(s);
      if (s.ball.ownerId === tackler.id || tackler.hasBall) everHadBall = true;
      if (s.phase === 'live') {
        expect(s.controlledPlayerId).not.toBe(tackler.id);
        const ctrl = s.players.find((p) => p.id === s.controlledPlayerId);
        if (ctrl) expect(ctrl.redCarded || ctrl.subbedOut).toBe(false);
      }
    }
    expect(everHadBall).toBe(false);
    expect(tackler.redCarded).toBe(true);
    expect(finite(s)).toBe(true);
  });

  it('every foul adds stoppage time', () => {
    const before = makeMatch().stoppageMinutes;
    const r = findDuel({ ax: 5, z: 0 }, isFoul);
    expect(r.s.stoppageMinutes).toBeGreaterThan(before);
  });

  it('an AI penalty is actually taken and play continues (no stuck set-piece)', () => {
    const r = findDuel({ ax: 45, z: 2 }, isFoul);
    expect(r.s.setPiece?.type).toBe('penalty');
    const homeScore = r.s.homeScore;
    const t = runUntil(r.s, () => r.s.phase !== 'set-piece', 300);
    expect(t).toBeGreaterThanOrEqual(0);
    expect(['live', 'goal']).toContain(r.s.phase);
    expect(r.s.homeScore).toBe(homeScore); // a home penalty concession can never score for home
    expect(r.s.stats.away.shots).toBeGreaterThanOrEqual(1);
  });

  it('BUG: a whiffed slide into empty space is not counted as a tackle in the match stats', () => {
    const s = makeMatch({ controlSide: 'home' }, 31);
    goLive(s);
    park(s);
    const me = outfield(s, 'home')[3];
    me.pos = { x: -10, y: 0, z: 20 };
    control(s, me);
    const carrier = outfield(s, 'away')[8];
    carrier.pos = { x: 20, y: 0, z: -20 }; // 40 m away
    own(s, carrier);
    stepMatch(s, DT, input({ throughJustPressed: true }));
    expect(me.action).toBe('slide');
    expect(s.stats.home.tackles).toBe(0);
    expect(me.stats.tackles).toBe(0);
  });

  it('BUG: a goalkeeper holding the ball in his hands cannot be tackled and robbed', () => {
    let robbed = 0;
    for (let rng = 1; rng <= 200; rng++) {
      const s = makeMatch({ controlSide: 'home' }, 55);
      goLive(s);
      park(s);
      const keeper = gk(s, 'away'); // away keeper defends +x in the first half
      keeper.pos = { x: 47, y: 0, z: 0 };
      keeper.facing = Math.PI;
      keeper.action = 'gk-catch';
      keeper.aiDecisionTimer = 1.0; // still holding it
      own(s, keeper);
      const striker = outfield(s, 'home')[9];
      striker.pos = { x: 46, y: 0, z: 0 };
      striker.facing = 0;
      control(s, striker);
      s.rngState = rng;
      stepMatch(s, DT, input({ passJustPressed: true }));
      if (s.ball.ownerId === striker.id) robbed++;
    }
    expect(robbed).toBe(0);
  });
});

// ---------------------------------------------------------------------------------------------
/** Home attacks +x in the first half (dir = 1) and -x in the second half. Coordinates are in the home attacking frame. */
function offsideSetup(strikerAx: number, defLineAx = 30, passerAx = 26, opts: { secondHalf?: boolean; controlSide?: 'home' | 'away' | 'spectate' } = {}) {
  const s = makeMatch({ controlSide: opts.controlSide ?? 'spectate' }, 99);
  if (opts.secondHalf) setSecondHalf(s);
  goLive(s);
  park(s);
  const dir = getAttackDir(s, 'home');
  const passer = outfield(s, 'home')[6];
  const striker = outfield(s, 'home')[9];
  passer.pos = { x: passerAx * dir, y: 0, z: 0 };
  passer.facing = dir === 1 ? 0 : Math.PI;
  striker.pos = { x: strikerAx * dir, y: 0, z: 0 };
  outfield(s, 'away').forEach((d, i) => { d.pos = { x: defLineAx * dir, y: 0, z: (i % 2 ? 1 : -1) * (12 + i * 1.5) }; });
  own(s, passer);
  return { s, passer, striker, dir };
}
const offsideEvents = (s: MatchState) => s.events.filter((e) => e.type === 'offside');

describe('Agent 05 — offside', () => {
  it('a pass to a player beyond the second-last defender is flagged offside: indirect FK to defenders at the offender\'s spot', () => {
    const { s, passer, striker } = offsideSetup(34);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 16, 0.25, 0, 0, 'pass');
    const t = runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live');
    expect(t).toBeGreaterThanOrEqual(0);
    expect(offsideEvents(s)).toHaveLength(1);
    expect(offsideEvents(s)[0].playerId).toBe(striker.id);
    expect(s.stats.home.offsides).toBe(1);
    expect(s.setPiece?.type).toBe('free-kick');
    expect(s.setPiece?.team).toBe('away');
    // restart where the offender received the ball (striker started at x=34; he is then pushed 9.15 m away by the FK)
    expect(s.setPiece!.pos.x).toBeGreaterThan(32);
    expect(s.setPiece!.pos.x).toBeLessThan(35.5);
  });

  it('a player level with / behind the second-last defender is onside and keeps the ball', () => {
    const { s, passer, striker } = offsideSetup(29.5);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 16, 0.25, 0, 0, 'pass');
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live');
    expect(offsideEvents(s)).toHaveLength(0);
    expect(s.ball.ownerId).toBe(striker.id);
  });

  it('cannot be offside in your own half even when beyond every defender', () => {
    // defenders pushed into the home half, striker in his own half beyond them
    const { s, passer, striker } = offsideSetup(-2, -8, -12);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 15, 0.25, 0, 0, 'pass');
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live');
    expect(offsideEvents(s)).toHaveLength(0);
    expect(s.ball.ownerId).toBe(striker.id);
  });

  it('a player behind the ball (back pass) is never offside', () => {
    // passer is beyond the defensive line and squares it back to a striker who is also beyond, but behind the ball
    const { s, passer, striker } = offsideSetup(33, 30, 38);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 14, 0.25, 0, 0, 'pass');
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live');
    expect(offsideEvents(s)).toHaveLength(0);
    expect(s.ball.ownerId).toBe(striker.id);
  });

  it('being in an offside position is not an offence if an onside team-mate receives the pass', () => {
    const { s, passer, striker } = offsideSetup(45);
    const receiver = outfield(s, 'home')[8];
    receiver.pos = { x: 29, y: 0, z: 0 };
    kickBall(s, passer, receiver.pos.x, receiver.pos.z, 13, 0.25, 0, 0, 'pass');
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live');
    expect(offsideEvents(s)).toHaveLength(0);
    expect(s.ball.ownerId).toBe(receiver.id);
    void striker;
  });

  it('offside is judged correctly after the teams change ends (home attacking -x)', () => {
    const { s, passer, striker, dir } = offsideSetup(34, 30, 26, { secondHalf: true });
    expect(dir).toBe(-1);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 16, 0.25, 0, 0, 'pass');
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live');
    expect(offsideEvents(s)).toHaveLength(1);
    expect(s.setPiece?.team).toBe('away');
  });

  it('an opponent touching the ball in between resets offside', () => {
    const { s, passer, striker } = offsideSetup(34);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 16, 0.25, 0, 0, 'pass');
    // an away defender intercepts first, then loses it loose to the striker
    const def = outfield(s, 'away')[0];
    def.pos = { x: s.ball.pos.x + 0.5, y: 0, z: 0 };
    runUntil(s, () => s.ball.ownerId !== null, 60);
    expect(s.ball.ownerId).toBe(def.id);
    expect(offsideEvents(s)).toHaveLength(0);
  });

  it('there is no offside directly from a throw-in', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 5);
    goLive(s);
    park(s);
    const striker = outfield(s, 'home')[9];
    // away defenders all deep in own half on x=20, keeper on line; throw at x=25, receiver beyond them at x=32
    outfield(s, 'away').forEach((d, i) => { d.pos = { x: 20, y: 0, z: -20 + i * 2 }; });
    striker.pos = { x: 30, y: 0, z: 28 };
    s.ball.lastTouchTeam = 'away';
    s.ball.pos = { x: 27, y: 0.11, z: PITCH.HALF_WIDTH + 0.6 };
    // trigger via out of bounds
    s.ball.vel = { x: 0, y: 0, z: 2 };
    runUntil(s, () => s.phase === 'set-piece', 30);
    expect(s.setPiece?.type).toBe('throw-in');
    // keep other home players far away so the striker is the receiver
    for (const p of outfield(s, 'home')) if (p.id !== striker.id && p.id !== s.setPiece!.takerId) p.pos = { x: -30, y: 0, z: p.pos.z };
    striker.pos = { x: 32, y: 0, z: 27 };
    runUntil(s, () => s.ball.ownerId !== null || (s.phase !== 'live' && s.setPiece?.type !== 'throw-in'), 400);
    expect(offsideEvents(s)).toHaveLength(0);
  });

  it('a free-kick pass CAN be offside', () => {
    const { s, passer, striker } = offsideSetup(34);
    // turn the situation into a free kick for home at the passer\'s spot
    s.ball.ownerId = null; passer.hasBall = false;
    s.phase = 'set-piece';
    s.setPiece = { type: 'free-kick', team: 'home', pos: { ...s.ball.pos }, takerId: passer.id, timer: 0, aimAngle: 0, power: 0.6, executed: false };
    // force the "pass" branch: free kick is < 32 m from goal so make AI choose pass by RNG search
    let called = false;
    for (let rng = 1; rng < 200 && !called; rng++) {
      const { s: s2, passer: p2, striker: st2 } = offsideSetup(34);
      s2.ball.ownerId = null; p2.hasBall = false;
      s2.phase = 'set-piece';
      s2.setPiece = { type: 'free-kick', team: 'home', pos: { ...s2.ball.pos }, takerId: p2.id, timer: 0, aimAngle: 0, power: 0.6, executed: false };
      // make the striker the target (closest to goal) and others far
      for (const p of outfield(s2, 'home')) if (p.id !== st2.id && p.id !== p2.id) p.pos = { x: -30, y: 0, z: p.pos.z };
      s2.rngState = rng;
      stepMatch(s2, DT, createEmptyInput());
      if (s2.stats.home.passesAttempted === 0) continue; // took a shot instead
      runUntil(s2, () => s2.ball.ownerId !== null || s2.phase !== 'live', 300);
      if (offsideEvents(s2).length === 1 && offsideEvents(s2)[0].playerId === st2.id) called = true;
    }
    expect(called).toBe(true);
    void striker;
  });

  it('BUG: a player in an offside position when a team-mate shoots is offside if he plays the rebound (off the post/keeper)', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 17);
    goLive(s);
    park(s);
    const shooter = outfield(s, 'home')[7];
    const poacher = outfield(s, 'home')[9];
    shooter.pos = { x: 33, y: 0, z: -6 };
    shooter.facing = 0;
    poacher.pos = { x: 46, y: 0, z: 6 }; // beyond every outfield defender (x=30), only the keeper is deeper
    outfield(s, 'away').forEach((d, i) => { d.pos = { x: 30, y: 0, z: (i % 2 ? 1 : -1) * (14 + i) }; });
    own(s, shooter);
    kickBall(s, shooter, PITCH.HALF_LENGTH, 3.66, 28, 1.5, 0, 0, 'shot');
    // the shot comes back off the post and drops at the poacher's feet (last touch is still the shooter)
    s.ball.pos = { x: 46.8, y: PITCH.BALL_RADIUS, z: 6 };
    s.ball.vel = { x: -2, y: 0, z: 0 };
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live', 60);
    expect(s.ball.ownerId).not.toBe(poacher.id); // currently: poacher simply keeps the ball
    expect(offsideEvents(s)).toHaveLength(1);
    expect(s.setPiece?.team).toBe('away');
  });

  it('BUG: a goalkeeper\'s throw/kick from hand to a team-mate in an offside position is offside', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 23);
    goLive(s);
    park(s);
    const keeper = gk(s, 'home');
    keeper.pos = { x: -48, y: 0, z: 0 };
    keeper.aiDecisionTimer = 0; // releases this tick
    own(s, keeper);
    const striker = outfield(s, 'home')[9];
    striker.pos = { x: 20, y: 0, z: 0 };
    outfield(s, 'away').forEach((d, i) => { d.pos = { x: 10, y: 0, z: (i % 2 ? 1 : -1) * (10 + i) }; });
    gk(s, 'away').pos = { x: 51, y: 0, z: 0 };
    stepMatch(s, DT, createEmptyInput());
    expect(s.ball.ownerId).toBeNull(); // keeper has released it
    // the long ball lands at the striker's feet
    s.ball.pos = { x: 20.8, y: PITCH.BALL_RADIUS, z: 0 };
    s.ball.vel = { x: -1, y: 0, z: 0 };
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live', 60);
    expect(s.ball.ownerId).not.toBe(striker.id); // currently: striker simply keeps the ball
    expect(offsideEvents(s)).toHaveLength(1);
  });

  it('BUG: a long clearance by a team-mate to a player in an offside position is offside', () => {
    const s = makeMatch({ controlSide: 'spectate' }, 29);
    goLive(s);
    park(s);
    const defender = outfield(s, 'home')[1];
    defender.pos = { x: -40, y: 0, z: 0 };
    defender.facing = 0;
    own(s, defender);
    const striker = outfield(s, 'home')[9];
    striker.pos = { x: 20, y: 0, z: 0 };
    outfield(s, 'away').forEach((d, i) => { d.pos = { x: 10, y: 0, z: (i % 2 ? 1 : -1) * (10 + i) }; });
    kickBall(s, defender, 20, 0, 24, 6.5, 0, 0, 'clear');
    s.ball.pos = { x: 20.8, y: PITCH.BALL_RADIUS, z: 0 };
    s.ball.vel = { x: -1, y: 0, z: 0 };
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live', 60);
    expect(s.ball.ownerId).not.toBe(striker.id); // currently: striker simply keeps the ball
    expect(offsideEvents(s)).toHaveLength(1);
  });

  it('BUG: an offside player cannot dodge the flag by "tackling" the loose pass with the tackle button', () => {
    const { s, passer, striker } = offsideSetup(34, 30, 26, { controlSide: 'home' });
    control(s, striker);
    kickBall(s, passer, striker.pos.x, striker.pos.z, 16, 0.25, 0, 0, 'pass');
    expect(s.ball.offsideSnapshot[striker.id]).toBe(true);
    runUntil(s, () => s.ball.ownerId !== null || s.phase !== 'live', 120, () => {
      const d = Math.hypot(s.ball.pos.x - striker.pos.x, s.ball.pos.z - striker.pos.z);
      return input({ passJustPressed: d < 1.75 });
    });
    expect(offsideEvents(s)).toHaveLength(1);
    expect(s.ball.ownerId).not.toBe(striker.id);
  });
});

// ---------------------------------------------------------------------------------------------
describe('Agent 05 — long runs & robustness', () => {
  function playFull(seed: number, difficulty: MatchSettings['difficulty']) {
    const s = createMatchState(cloneTeam(getTeamById('eng')), cloneTeam(getTeamById('ger')), makeSettings({ controlSide: 'spectate', halfLengthMinutes: 1, difficulty }), seed);
    for (let i = 0; i < 20000 && s.phase !== 'fulltime'; i++) {
      stepMatch(s, DT, createEmptyInput());
      if (s.phase === 'halftime') startSecondHalf(s);
    }
    return s;
  }

  it.each([[11, 'legendary'], [12, 'world-class'], [13, 'amateur']] as const)('AI v AI match (seed %i, %s): card/foul/offside stats stay consistent and nothing breaks', (seed, diff) => {
    const s = playFull(seed, diff);
    expect(s.phase).toBe('fulltime');
    expect(finite(s)).toBe(true);
    for (const t of ['home', 'away'] as const) {
      const ps = s.players.filter((p) => p.team === t);
      expect(s.stats[t].fouls).toBe(ps.reduce((a, p) => a + p.stats.fouls, 0));
      expect(s.stats[t].yellowCards).toBe(ps.reduce((a, p) => a + p.stats.yellowCards, 0));
      expect(s.stats[t].redCards).toBe(ps.reduce((a, p) => a + p.stats.redCards, 0));
      expect(s.stats[t].redCards).toBe(ps.filter((p) => p.redCarded).length);
      expect(s.stats[t].redCards).toBe(s.events.filter((e) => e.team === t && e.type === 'red').length);
      expect(s.stats[t].offsides).toBe(s.events.filter((e) => e.team === t && e.type === 'offside').length);
      expect(active(s, t).length).toBe(11 - s.stats[t].redCards);
      for (const p of ps) {
        expect(p.yellowCards).toBeLessThanOrEqual(2);
        if (p.yellowCards === 2) expect(p.redCarded).toBe(true);
        expect(p.stats.tacklesWon).toBeLessThanOrEqual(p.stats.tackles);
      }
    }
  });

  it('a team reduced to 6 players keeps simulating without NaN, crashes or ghost players', () => {
    const s = makeMatch({ controlSide: 'home' }, 64);
    outfield(s, 'home').slice(0, 5).forEach((p) => { p.redCarded = true; });
    expect(active(s, 'home')).toHaveLength(6);
    for (let i = 0; i < 3000; i++) {
      stepMatch(s, DT, input({ moveX: Math.sin(i / 50), moveZ: Math.cos(i / 70), passJustPressed: i % 90 === 0, throughJustPressed: i % 133 === 0 }));
      if (s.phase === 'halftime') startSecondHalf(s);
      if (s.phase === 'fulltime') break;
      const owner = s.players.find((p) => p.id === s.ball.ownerId);
      if (owner) expect(owner.redCarded).toBe(false);
    }
    expect(finite(s)).toBe(true);
  });
});
