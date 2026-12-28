import { describe, it, expect } from 'vitest';
import {
  createMatchState,
  stepMatch,
  createEmptyInput,
  startSecondHalf,
  skipReplay,
  getAttackDir,
} from '../src/game/engine';
import { TEAMS } from '../src/data/teams';
import { PITCH, PHYSICS } from '../src/game/constants';
import type { MatchState, PlayerState, MatchSettings, Difficulty, ControlInput } from '../src/game/types';

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function settings(o: Partial<MatchSettings> = {}): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 6,
    timeOfDay: 'day',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: 'broadcast',
    extraTime: false,
    penalties: false,
    controlSide: 'spectate',
    ...o,
  } as MatchSettings;
}

/** A match already in live play with a loose ball. Home defends x = -52.5. */
function live(seed: number, o: Partial<MatchSettings> = {}): MatchState {
  const s = createMatchState(TEAMS[0], TEAMS[1], settings(o), seed);
  s.phase = 'live';
  s.setPiece = null;
  s.bannerTimer = 0;
  s.ball.ownerId = null;
  for (const p of s.players) p.hasBall = false;
  return s;
}

function keeper(s: MatchState, team: 'home' | 'away'): PlayerState {
  return s.players.find((p) => p.team === team && p.assignedPosition === 'GK' && !p.subbedOut)!;
}

/** Move every player not in `keep` far away (other half) so they cannot interfere. */
function park(s: MatchState, keep: PlayerState[]): void {
  let i = 0;
  for (const p of s.players) {
    if (keep.includes(p)) continue;
    p.pos = { x: 30 + (i % 5) * 3, y: 0, z: -25 + Math.floor(i / 5) * 6 };
    p.vel = { x: 0, y: 0, z: 0 };
    i++;
  }
}

function setBall(
  s: MatchState,
  pos: [number, number, number],
  vel: [number, number, number],
  lastTouch: 'home' | 'away' | null,
): void {
  const b = s.ball;
  b.ownerId = null;
  b.pos = { x: pos[0], y: pos[1], z: pos[2] };
  b.vel = { x: vel[0], y: vel[1], z: vel[2] };
  b.spin = { x: 0, y: 0, z: 0 };
  b.lastTouchTeam = lastTouch;
  b.lastTouchPlayerId = null;
  b.outOfBoundsCooldown = 0;
  b.inGoal = null;
  b.offsideSnapshot = {};
  b.lastPasserTeam = null;
  b.lastPasserId = null;
}

function placeHomeKeeper(s: MatchState, x = -50.5, z = 0): PlayerState {
  const g = keeper(s, 'home');
  g.pos = { x, y: 0, z };
  g.vel = { x: 0, y: 0, z: 0 };
  return g;
}

function stepFor(s: MatchState, seconds: number, dt = 1 / 60, input?: () => ControlInput): void {
  const n = Math.round(seconds / dt);
  for (let i = 0; i < n; i++) {
    stepMatch(s, dt, input ? input() : createEmptyInput());
    if (s.phase !== 'live') return;
  }
}

function ownershipConsistent(s: MatchState): boolean {
  const holders = s.players.filter((p) => p.hasBall);
  if (s.ball.ownerId === null) return holders.length === 0;
  return holders.length === 1 && holders[0].id === s.ball.ownerId;
}

/**
 * Away team shoots at the home goal from (x0, y0, 0) with horizontal speed `spd`,
 * aimed to cross the goal line at z = aimZ. Returns how many of `n` seeds scored.
 */
function shotGoalRate(opts: {
  dt: number;
  x0: number;
  y0: number;
  vy?: number;
  aimZ: number;
  spd: number;
  difficulty: Difficulty;
  n: number;
  seedBase: number;
  lastTouch?: 'home' | 'away';
}): { goals: number; saves: number; held: number } {
  let goals = 0;
  let saves = 0;
  let held = 0;
  for (let k = 0; k < opts.n; k++) {
    const s = live(opts.seedBase + k, { difficulty: opts.difficulty });
    const g = placeHomeKeeper(s);
    park(s, [g]);
    const t = Math.abs(-PITCH.HALF_LENGTH - opts.x0) / opts.spd;
    setBall(s, [opts.x0, opts.y0, 0], [-opts.spd, opts.vy ?? 0, opts.aimZ / t], opts.lastTouch ?? 'away');
    const sv0 = s.stats.home.saves;
    stepFor(s, 1.5, opts.dt);
    if (s.homeScore + s.awayScore > 0) goals++;
    if (s.stats.home.saves > sv0) saves++;
    if (s.ball.ownerId === g.id) held++;
  }
  return { goals, saves, held };
}

/** Run a whole match (2 real minutes per half) at 60 Hz with no human input. */
function simulateMatch(seed: number, home: number, away: number, difficulty: Difficulty, onTick: (s: MatchState) => void): MatchState {
  const s = createMatchState(TEAMS[home], TEAMS[away], settings({ halfLengthMinutes: 2, difficulty }), seed);
  let ticks = 0;
  while (s.phase !== 'fulltime' && ticks < 60 * 60 * 8) {
    stepMatch(s, 1 / 60, createEmptyInput());
    ticks++;
    if (s.phase === 'halftime') startSecondHalf(s);
    if (s.phase === 'replay') skipReplay(s);
    onTick(s);
  }
  return s;
}

// ---------------------------------------------------------------------------
// Tests
// ---------------------------------------------------------------------------

describe('Agent 06 — goalkeepers & ball pickup', () => {
  describe('working behaviour', () => {
    it('AI keeper comes off his line and claims a slow loose ball in his own box', () => {
      const s = live(11);
      const g = placeHomeKeeper(s, -50.5, 0);
      park(s, [g]);
      setBall(s, [-44, 0.11, 3], [0, 0, 0], 'away');
      stepFor(s, 2.0);
      // he either still holds it, or has already distributed it (released with a kick)
      const claimed = s.ball.ownerId === g.id || s.ball.lastTouchPlayerId === g.id;
      expect(claimed).toBe(true);
      expect(Math.abs(g.pos.x - -PITCH.HALF_LENGTH)).toBeLessThan(PITCH.PENALTY_BOX_DEPTH);
    });

    it('AI keeper does not hold the ball forever — he kicks it upfield within a few seconds', () => {
      const s = live(12);
      const g = placeHomeKeeper(s, -49, 0);
      park(s, [g]);
      setBall(s, [-48.5, 0.2, 0], [0, 0, 0], 'away');
      stepMatch(s, 1 / 60, createEmptyInput());
      expect(s.ball.ownerId).toBe(g.id);
      expect(g.action).toBe('gk-catch');
      let releasedAfter = -1;
      for (let i = 0; i < 60 * 6; i++) {
        stepMatch(s, 1 / 60, createEmptyInput());
        if (s.ball.ownerId !== g.id) {
          releasedAfter = i / 60;
          break;
        }
      }
      expect(releasedAfter).toBeGreaterThanOrEqual(0);
      expect(releasedAfter).toBeLessThan(6);
      // the release is a kick upfield (towards the opponents' half), not a backwards dribble
      expect(s.ball.lastTouchPlayerId).toBe(g.id);
      expect(s.ball.vel.x * getAttackDir(s, 'home')).toBeGreaterThan(0);
      expect(ownershipConsistent(s)).toBe(true);
    });

    it('keeper positions between ball and goal, shading toward the ball side and staying inside the posts', () => {
      for (const side of [-1, 1]) {
        const s = live(13);
        const g = placeHomeKeeper(s, -50, 0);
        park(s, [g]);
        setBall(s, [-35, 0.11, side * 18], [0, 0, 0], 'away');
        // keep the ball still and let the keeper settle
        for (let i = 0; i < 120; i++) {
          s.ball.pos = { x: -35, y: 0.11, z: side * 18 };
          s.ball.vel = { x: 0, y: 0, z: 0 };
          stepMatch(s, 1 / 60, createEmptyInput());
        }
        expect(Math.sign(g.pos.z)).toBe(side);
        expect(Math.abs(g.pos.z)).toBeLessThanOrEqual(PITCH.GOAL_HALF_WIDTH);
        expect(g.pos.x).toBeGreaterThan(-PITCH.HALF_LENGTH);
        expect(g.pos.x).toBeLessThan(-PITCH.HALF_LENGTH + 6);
      }
    });

    it('keeper dives toward a shot heading for the corner (dive animation is triggered)', () => {
      const s = live(14);
      const g = placeHomeKeeper(s);
      park(s, [g]);
      setBall(s, [-40, 1.0, 0], [-26, 1.5, 3.3 * 26 / 12.5], 'away');
      let dived = false;
      for (let i = 0; i < 40 && s.phase === 'live'; i++) {
        stepMatch(s, 1 / 60, createEmptyInput());
        if (g.action === 'gk-dive-right' || g.action === 'gk-dive-left') dived = true;
      }
      expect(dived).toBe(true);
    });

    it('AI keepers stay in their penalty area, in front of the goal line, with finite positions over full matches', () => {
      const diffs: Difficulty[] = ['amateur', 'professional', 'legendary'];
      for (let m = 0; m < 3; m++) {
        let worst = 0;
        let worstZ = 0;
        let behindLine = 0;
        let nonFinite = 0;
        simulateMatch(100 + m * 7, m + 2, m + 6, diffs[m], (s) => {
          if (s.phase !== 'live') return;
          for (const t of ['home', 'away'] as const) {
            const g = keeper(s, t);
            const goalX = -getAttackDir(s, t) * PITCH.HALF_LENGTH;
            if (!Number.isFinite(g.pos.x) || !Number.isFinite(g.pos.z)) nonFinite++;
            worst = Math.max(worst, Math.abs(g.pos.x - goalX));
            worstZ = Math.max(worstZ, Math.abs(g.pos.z));
            if (Math.abs(g.pos.x) > PITCH.HALF_LENGTH + 0.05) behindLine++;
          }
        });
        expect(nonFinite).toBe(0);
        expect(behindLine).toBe(0);
        expect(worst).toBeLessThanOrEqual(PITCH.PENALTY_BOX_DEPTH);
        expect(worstZ).toBeLessThanOrEqual(PITCH.PENALTY_BOX_HALF_WIDTH);
      }
    });

    it('a parried shot leaves the ball loose, moving away from goal, with finite physics', () => {
      // find a seed where the keeper parries rather than holds
      let parried = 0;
      for (let k = 0; k < 20; k++) {
        const s = live(200 + k);
        const g = placeHomeKeeper(s);
        park(s, [g]);
        setBall(s, [-38, 1.2, 0], [-30, 1.5, 2.2 * 30 / 14.5], 'away');
        for (let i = 0; i < 40 && s.phase === 'live'; i++) {
          stepMatch(s, 1 / 60, createEmptyInput());
          if (s.ball.lastTouchPlayerId === g.id && s.ball.ownerId === null) {
            parried++;
            expect(s.ball.vel.x).toBeGreaterThan(0); // away from the home goal (x = -52.5)
            expect(Number.isFinite(s.ball.pos.x + s.ball.pos.y + s.ball.pos.z)).toBe(true);
            break;
          }
        }
      }
      expect(parried).toBeGreaterThan(0);
    });

    it('overlapping players are pushed apart by collision resolution', () => {
      const s = live(15);
      const g = placeHomeKeeper(s, -49, 0);
      const a = s.players.find((p) => p.team === 'away' && p.slotIndex === 9)!;
      a.pos = { x: -49.3, y: 0, z: 0.1 };
      a.vel = { x: 0, y: 0, z: 0 };
      park(s, [g, a]);
      setBall(s, [0, 0.11, 0], [0, 0, 0], null);
      stepMatch(s, 1 / 60, createEmptyInput());
      const d = Math.hypot(g.pos.x - a.pos.x, g.pos.z - a.pos.z);
      expect(d).toBeGreaterThanOrEqual(PHYSICS.PLAYER_RADIUS * 2 - 0.05);
    });

    it('ball ownership flags stay consistent with ball.ownerId through ordinary AI play', () => {
      // First minute of an AI-vs-AI match (before any foul/set piece in this seed)
      const s = createMatchState(TEAMS[3], TEAMS[4], settings({ halfLengthMinutes: 2 }), 777);
      let bad = 0;
      for (let i = 0; i < 60 * 20; i++) {
        const before = s.stats.home.fouls + s.stats.away.fouls;
        stepMatch(s, 1 / 60, createEmptyInput());
        if (s.stats.home.fouls + s.stats.away.fouls !== before) break; // foul path covered by a BUG test below
        if (s.phase === 'replay') skipReplay(s);
        if (!ownershipConsistent(s)) bad++;
      }
      expect(bad).toBe(0);
    });
  });

  describe('bugs', () => {
    it('BUG: keeper save success must not depend on the frame rate (save roll is repeated every tick)', () => {
      // Same penalty-spot shot into the corner, same seeds, only the render/frame dt differs.
      const common = { x0: -41.5, y0: 1.0, aimZ: 3.0, spd: 34, difficulty: 'amateur' as Difficulty, n: 80, seedBase: 7000 };
      const fast = shotGoalRate({ ...common, dt: 1 / 120 });
      const slow = shotGoalRate({ ...common, dt: 1 / 20 });
      // Observed: ~0% goals at 120 Hz vs ~45% at 20 Hz.
      expect(Math.abs(fast.goals - slow.goals) / common.n).toBeLessThan(0.15);
    });

    it("BUG: AI keeper's distribution must actually leave him — he must not re-catch his own kick", () => {
      let trapped = 0;
      const n = 10;
      for (let k = 0; k < n; k++) {
        const s = live(12 + k);
        const g = placeHomeKeeper(s, -49, 0);
        setBall(s, [-48.5, 0.2, 0], [0, 0, 0], 'away');
        stepMatch(s, 1 / 60, createEmptyInput());
        expect(s.ball.ownerId).toBe(g.id);
        let kicks = 0;
        let away = false;
        for (let i = 0; i < 60 * 3; i++) {
          const owned = s.ball.ownerId === g.id;
          stepMatch(s, 1 / 60, createEmptyInput());
          if (owned && s.ball.ownerId !== g.id) kicks++;
          const d = Math.hypot(s.ball.pos.x - g.pos.x, s.ball.pos.z - g.pos.z);
          if (s.ball.ownerId !== g.id && d > 6) {
            away = true;
            break;
          }
          if (s.phase !== 'live') break;
        }
        if (!away || kicks > 1) trapped++;
      }
      // Observed: every time, the keeper catches his own kick on the next tick, holds 0.75 s, kicks again...
      // for 8-12 s (9-17 kicks, each counted as a pass attempt).
      expect(trapped).toBe(0);
    });

    it('BUG: an opponent must not be able to tackle the ball out of the keeper\'s hands', () => {
      let stolen = 0;
      let caught = 0;
      for (let k = 0; k < 30; k++) {
        const s = live(300 + k);
        const g = placeHomeKeeper(s, -49, 0);
        const a = s.players.find((p) => p.team === 'away' && p.assignedPosition === 'FWD')!;
        a.pos = { x: -46.8, y: 0, z: 0.6 };
        a.vel = { x: 0, y: 0, z: 0 };
        park(s, [g, a]);
        setBall(s, [-48.5, 0.3, 0], [0, 0, 0], 'away');
        stepMatch(s, 1 / 60, createEmptyInput());
        if (s.ball.ownerId !== g.id || g.action !== 'gk-catch') continue;
        caught++;
        for (let i = 0; i < 45; i++) {
          stepMatch(s, 1 / 60, createEmptyInput());
          // only count a direct dispossession, not the keeper kicking it into the striker
          if (s.ball.ownerId === a.id && g.action !== 'kick') {
            stolen++;
            break;
          }
          if (s.ball.ownerId !== g.id) break; // keeper kicked it away / play stopped
        }
      }
      expect(caught).toBeGreaterThan(10);
      expect(stolen).toBe(0); // observed: the striker strips the keeper in most trials
    });

    it('BUG: keeper must try to stop a ball deflected toward goal by his own teammate', () => {
      // Head-height ball (too high for the generic pickup) almost straight at the keeper.
      const base = { dt: 1 / 60, x0: -40, y0: 2.0, vy: 3.0, aimZ: 0.8, spd: 22, difficulty: 'professional' as Difficulty, n: 40, seedBase: 900 };
      const fromOpponent = shotGoalRate({ ...base, lastTouch: 'away' });
      const fromTeammate = shotGoalRate({ ...base, lastTouch: 'home' });
      // Observed: 0/40 goals from the opponent's shot, 40/40 own goals from the identical teammate deflection.
      expect(fromTeammate.goals).toBeLessThan(base.n);
      expect(fromTeammate.goals - fromOpponent.goals).toBeLessThanOrEqual(base.n * 0.3);
    });

    it('BUG: only the set-piece taker may own the ball after a foul; ownership flags must stay consistent', () => {
      // Human home defender fouls the away carrier; an away teammate stands right next to the spot.
      let fouls = 0;
      let wrongOwner = 0;
      let desync = 0;
      for (let k = 0; k < 40; k++) {
        const s = live(4000 + k, { controlSide: 'home' });
        const H = s.players.find((p) => p.team === 'home' && p.slotIndex === 4)!;
        const B = s.players.find((p) => p.team === 'away' && p.slotIndex === 9)!;
        const C = s.players.find((p) => p.team === 'away' && p.slotIndex === 10)!;
        B.pos = { x: 0, y: 0, z: 0 };
        B.facing = Math.PI;
        H.pos = { x: -1.2, y: 0, z: 0 };
        C.pos = { x: 0.2, y: 0, z: 0.5 };
        park(s, [H, B, C]);
        s.ball.ownerId = B.id;
        B.hasBall = true;
        s.ball.pos = { x: -0.6, y: 0.11, z: 0 };
        s.ball.vel = { x: 0, y: 0, z: 0 };
        for (const p of s.players) p.isControlled = false;
        H.isControlled = true;
        s.controlledPlayerId = H.id;
        B.aiDecisionTimer = 5;
        const tackle = createEmptyInput();
        tackle.passJustPressed = true;
        const f0 = s.stats.home.fouls;
        stepMatch(s, 1 / 60, tackle);
        if (s.stats.home.fouls === f0 || s.phase !== 'set-piece' || !s.setPiece) continue;
        fouls++;
        if (s.ball.ownerId !== null && s.ball.ownerId !== s.setPiece.takerId) wrongOwner++;
        for (let i = 0; i < 120; i++) {
          stepMatch(s, 1 / 60, createEmptyInput());
          if (!ownershipConsistent(s)) {
            desync++;
            break;
          }
        }
      }
      expect(fouls).toBeGreaterThan(3);
      expect(wrongOwner).toBe(0);
      expect(desync).toBe(0);
    });

    it("BUG: after the user's keeper kicks the ball away, he must not be left under manual control out of his goal", () => {
      const s = live(21, { controlSide: 'home' });
      const g = placeHomeKeeper(s, -49, 0);
      park(s, [g]);
      setBall(s, [-48.5, 0.3, 0], [0, 0, 0], 'away');
      stepMatch(s, 1 / 60, createEmptyInput());
      expect(s.ball.ownerId).toBe(g.id);
      expect(s.controlledPlayerId).toBe(g.id); // control passes to the keeper on the catch (fine)
      // user boots it long
      const kick = createEmptyInput();
      kick.shootJustReleased = true;
      kick.shootHoldTime = 0.8;
      kick.moveX = 1;
      stepMatch(s, 1 / 60, kick);
      expect(s.ball.ownerId).toBeNull();
      // user keeps pushing "right" for 2 s expecting to steer an outfield player
      stepFor(s, 2, 1 / 60, () => {
        const m = createEmptyInput();
        m.moveX = 1;
        return m;
      });
      // Observed: control never leaves the keeper, who runs ~17 m out of his area leaving the goal empty.
      expect(Math.abs(g.pos.x - -PITCH.HALF_LENGTH)).toBeLessThanOrEqual(PITCH.PENALTY_BOX_DEPTH);
    });

    it('BUG: a shot caught by the keeper is credited as a save', () => {
      // Hard, on-target shot straight at the keeper — he always ends up holding it.
      let held = 0;
      let credited = 0;
      for (let k = 0; k < 20; k++) {
        const s = live(1000 + k);
        const g = placeHomeKeeper(s);
        park(s, [g]);
        setBall(s, [-36, 0.8, 0], [-24, 1.0, 0], 'away');
        const sv0 = s.stats.home.saves;
        for (let i = 0; i < 60 && s.phase === 'live'; i++) {
          stepMatch(s, 1 / 60, createEmptyInput());
          if (s.ball.ownerId === g.id) break;
        }
        if (s.ball.ownerId === g.id) {
          held++;
          if (s.stats.home.saves > sv0 && g.stats.saves > 0) credited++;
        }
      }
      expect(held).toBeGreaterThan(10);
      expect(credited).toBe(held); // observed: 0 saves credited
    });

    it('BUG: keeper is not credited with a save (or a parry) for a shot that is going wide', () => {
      let credited = 0;
      let wentOut = 0;
      const n = 30;
      for (let k = 0; k < n; k++) {
        const s = live(1500 + k);
        const g = placeHomeKeeper(s, -50.5, 2.0);
        park(s, [g]);
        // aimed to cross the goal line at z = 5.2, i.e. ~1.5 m outside the post
        setBall(s, [-40, 1.0, 1.5], [-24, 1.5, (5.2 - 1.5) * 24 / 12.5], 'away');
        const sv0 = s.stats.home.saves;
        stepFor(s, 1.0);
        if (s.stats.home.saves > sv0) credited++;
        if (s.phase === 'set-piece') wentOut++;
      }
      // Observed: 30/30 credited as saves and parried back into play.
      expect(credited).toBe(0);
      expect(wentOut).toBeGreaterThan(n / 2);
    });
  });
});
