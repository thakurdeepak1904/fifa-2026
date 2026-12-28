import { describe, it, expect } from 'vitest';
import { stepBallPhysics, sanitizeFinite, clampVecSpeed } from '../src/game/physics';
import { PHYSICS, PITCH, WEATHER_MODIFIERS } from '../src/game/constants';
import type { BallState, MatchSettings, MatchState, Weather } from '../src/game/types';
import {
  createMatchState,
  createEmptyInput,
  stepMatch,
  kickBall,
  triggerSetPiece,
  startPenaltyShootout,
  launchPenaltyKick,
} from '../src/game/engine';
import { getTeamById } from '../src/data/teams';

function makeBall(overrides: Partial<BallState> = {}): BallState {
  return {
    pos: { x: 0, y: PITCH.BALL_RADIUS, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    ownerId: null,
    lastTouchTeam: null,
    lastTouchPlayerId: null,
    lastPasserTeam: null,
    lastPasserId: null,
    lastPassTime: 0,
    offsideSnapshot: {},
    inGoal: null,
    netRipple: 0,
    netRipplePoint: { x: 0, y: 0, z: 0 },
    outOfBoundsCooldown: 0,
    postHitCooldown: 0,
    ...overrides,
  };
}

function isBallFinite(ball: BallState): boolean {
  return (
    Number.isFinite(ball.pos.x) &&
    Number.isFinite(ball.pos.y) &&
    Number.isFinite(ball.pos.z) &&
    Number.isFinite(ball.vel.x) &&
    Number.isFinite(ball.vel.y) &&
    Number.isFinite(ball.vel.z) &&
    Number.isFinite(ball.spin.x) &&
    Number.isFinite(ball.spin.y) &&
    Number.isFinite(ball.spin.z) &&
    Number.isFinite(ball.postHitCooldown) &&
    Number.isFinite(ball.outOfBoundsCooldown) &&
    Number.isFinite(ball.netRipple)
  );
}

// Deterministic Mulberry32 PRNG for reproducible stress testing
function createRng(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const MATCH_SETTINGS: MatchSettings = {
  difficulty: 'professional',
  halfLengthMinutes: 4,
  timeOfDay: 'day',
  weather: 'clear',
  stadiumId: 'test',
  camera: 'tele',
  extraTime: false,
  penalties: true,
  controlSide: 'home',
};

function newMatch(controlSide: MatchSettings['controlSide'] = 'home', seed = 12345): MatchState {
  return createMatchState(getTeamById('arg'), getTeamById('fra'), { ...MATCH_SETTINGS, controlSide }, seed);
}

function cloneBall(b: BallState): BallState {
  return JSON.parse(JSON.stringify(b));
}

/** Human finesse/normal shot through the real input path; returns the ball right after the kick. */
function humanShot(attackDir: 1 | -1, moveZ: number, finesse: boolean): BallState {
  const s = newMatch('home');
  s.homeAttackDir = attackDir;
  s.phase = 'live';
  s.setPiece = null;
  for (const q of s.players) {
    q.isControlled = false;
    q.hasBall = false;
  }
  const p = s.players.find((q) => q.team === 'home' && q.assignedPosition !== 'GK')!;
  // keep everybody else far away so nobody touches the ball
  for (const q of s.players) if (q !== p) q.pos = { x: 0, y: 0, z: -30 };
  p.pos = { x: attackDir * 28, y: 0, z: 0 };
  p.vel = { x: 0, y: 0, z: 0 };
  p.facing = attackDir === 1 ? 0 : Math.PI;
  p.kickCooldown = 0;
  p.hasBall = true;
  p.isControlled = true;
  s.controlledPlayerId = p.id;
  s.ball.ownerId = p.id;
  s.ball.pos = { x: p.pos.x + attackDir * 0.6, y: PITCH.BALL_RADIUS, z: 0 };
  stepMatch(s, 1 / 60, { ...createEmptyInput(), shootJustReleased: true, shootHoldTime: 0.6, finesse, moveZ });
  expect(s.ball.ownerId).toBeNull();
  return cloneBall(s.ball);
}

describe('Agent 01 — Core Physics & Ball Dynamics', () => {
  describe('0. Constants & Utility Functions', () => {
    it('defines valid FIFA-scale pitch, physics, and ordered weather modifiers', () => {
      expect(PITCH.LENGTH).toBe(105);
      expect(PITCH.WIDTH).toBe(68);
      expect(PITCH.HALF_LENGTH).toBe(52.5);
      expect(PITCH.HALF_WIDTH).toBe(34);
      expect(PITCH.GOAL_WIDTH).toBeCloseTo(7.32, 4);
      expect(PITCH.GOAL_HEIGHT).toBeCloseTo(2.44, 4);
      expect(PITCH.PENALTY_SPOT_DIST).toBe(11.0);
      expect(PITCH.BALL_RADIUS).toBeCloseTo(0.115, 4);
      expect(PHYSICS.GRAVITY).toBeCloseTo(9.81, 4);
      expect(PHYSICS.MAX_BALL_SPEED).toBe(42.0);

      expect(WEATHER_MODIFIERS.rain.friction).toBeLessThan(WEATHER_MODIFIERS.clear.friction);
      expect(WEATHER_MODIFIERS.clear.friction).toBeLessThan(WEATHER_MODIFIERS.snow.friction);
      expect(WEATHER_MODIFIERS.snow.bounce).toBeLessThan(WEATHER_MODIFIERS.rain.bounce);
      expect(WEATHER_MODIFIERS.rain.bounce).toBeLessThan(WEATHER_MODIFIERS.clear.bounce);
      expect(WEATHER_MODIFIERS.clear.ballDrag).toBeLessThan(WEATHER_MODIFIERS.rain.ballDrag);
      expect(WEATHER_MODIFIERS.rain.ballDrag).toBeLessThan(WEATHER_MODIFIERS.snow.ballDrag);
    });

    it('sanitizeFinite handles valid numbers, NaN, and +/-Infinity', () => {
      expect(sanitizeFinite(3.14)).toBe(3.14);
      expect(sanitizeFinite(-0)).toBe(-0);
      expect(sanitizeFinite(NaN)).toBe(0);
      expect(sanitizeFinite(NaN, 0.115)).toBe(0.115);
      expect(sanitizeFinite(Infinity, 5)).toBe(5);
      expect(sanitizeFinite(-Infinity, -5)).toBe(-5);
    });

    it('clampVecSpeed clamps over-speed vectors (keeping direction) and leaves slower ones alone', () => {
      const v1 = { x: 30, y: 40, z: 0 };
      clampVecSpeed(v1, 42);
      expect(Math.hypot(v1.x, v1.y, v1.z)).toBeCloseTo(42, 6);
      expect(v1.y / v1.x).toBeCloseTo(40 / 30, 9);

      const v2 = { x: 3, y: 4, z: 0 };
      clampVecSpeed(v2, 42);
      expect(v2).toEqual({ x: 3, y: 4, z: 0 });
    });
  });

  describe('1. Gravity Drop Timing & Bounce Restitution', () => {
    it('matches gravity drop timing and weather bounce restitution ordering (clear > rain > snow)', () => {
      const weathers: Weather[] = ['clear', 'rain', 'snow'];
      const dt = 1 / 120;
      const startY = 10.0;
      const fallDist = startY - PITCH.BALL_RADIUS;
      const vacuumTime = Math.sqrt((2 * fallDist) / PHYSICS.GRAVITY);
      const stats: Record<string, {
        dropTime: number;
        impactVy: number;
        reboundVy: number;
        restitutionMeasured: number;
        expectedRestitution: number;
        reboundPeakY: number;
        bouncedHard: boolean;
        hitSpeed: number;
      }> = {};

      for (const w of weathers) {
        const ball = makeBall({ pos: { x: 0, y: startY, z: 0 } });
        let t = 0;
        let prevVy = 0;
        let dropTime = 0;
        let impactVy = 0;
        let reboundVy = 0;
        let bouncedHard = false;
        let hitSpeed = 0;
        let bounced = false;
        let reboundPeakY = PITCH.BALL_RADIUS;

        for (let i = 0; i < 600; i++) {
          prevVy = ball.vel.y;
          const res = stepBallPhysics(ball, dt, w, false);
          t += dt;
          if (!bounced && res.bouncedHard) {
            bounced = true;
            dropTime = t;
            // Approximate pre-impact vy (after gravity & drag on that substep)
            impactVy = Math.abs(prevVy - PHYSICS.GRAVITY * dt);
            reboundVy = ball.vel.y;
            bouncedHard = res.bouncedHard;
            hitSpeed = res.hitSpeed;
          } else if (bounced) {
            if (ball.pos.y > reboundPeakY) reboundPeakY = ball.pos.y;
            if (ball.vel.y < 0 && reboundPeakY > PITCH.BALL_RADIUS + 0.1) break;
          }
        }

        const expectedRestitution = PHYSICS.BOUNCE_RESTITUTION * WEATHER_MODIFIERS[w].bounce;
        stats[w] = {
          dropTime: Number(dropTime.toFixed(4)),
          impactVy: Number(impactVy.toFixed(4)),
          reboundVy: Number(reboundVy.toFixed(4)),
          restitutionMeasured: Number((reboundVy / hitSpeed).toFixed(4)),
          expectedRestitution: Number(expectedRestitution.toFixed(4)),
          reboundPeakY: Number(reboundPeakY.toFixed(4)),
          bouncedHard,
          hitSpeed: Number(hitSpeed.toFixed(4)),
        };

        // Drop time should be close to vacuumTime (slightly longer due to air drag)
        expect(dropTime).toBeGreaterThan(vacuumTime * 0.99);
        expect(dropTime).toBeLessThan(vacuumTime * 1.25);
        expect(bouncedHard).toBe(true);
        // Restitution ratio should match BOUNCE_RESTITUTION * wm.bounce. reboundVy is read at the end of
        // the frame, after the remaining sub-steps applied gravity/drag, so allow ~0.01 of slack.
        expect(Math.abs(reboundVy / hitSpeed - expectedRestitution)).toBeLessThan(0.01);
      }

      console.log('METRIC gravity_bounce:', JSON.stringify({ vacuumTime: Number(vacuumTime.toFixed(4)), stats }));

      // Weather bounce ordering
      expect(stats.clear.reboundPeakY).toBeGreaterThan(stats.rain.reboundPeakY);
      expect(stats.rain.reboundPeakY).toBeGreaterThan(stats.snow.reboundPeakY);
      expect(stats.clear.restitutionMeasured).toBeGreaterThan(stats.rain.restitutionMeasured);
      expect(stats.rain.restitutionMeasured).toBeGreaterThan(stats.snow.restitutionMeasured);

      // Drag ordering: clear falls slightly faster than rain < snow
      expect(stats.clear.dropTime).toBeLessThanOrEqual(stats.rain.dropTime);
      expect(stats.rain.dropTime).toBeLessThanOrEqual(stats.snow.dropTime);
    });

    it('settles cleanly without micro-bouncing when impact |vy| <= 1.2', () => {
      // h = 0.05 => impact vy ~ sqrt(2 * 9.81 * 0.05) = 0.99 m/s < 1.2
      const ball = makeBall({ pos: { x: 0, y: PITCH.BALL_RADIUS + 0.05, z: 0 } });
      let everBouncedHard = false;
      for (let i = 0; i < 60; i++) {
        const res = stepBallPhysics(ball, 1 / 60, 'clear', false);
        if (res.bouncedHard) everBouncedHard = true;
      }
      expect(everBouncedHard).toBe(false);
      expect(ball.pos.y).toBe(PITCH.BALL_RADIUS);
      expect(ball.vel.y).toBe(0);
    });

    it('a bounce damps but never reverses or boosts horizontal speed, in every weather', () => {
      const results: Record<string, number> = {};
      for (const w of ['clear', 'rain', 'snow'] as Weather[]) {
        const ball = makeBall({
          pos: { x: 0, y: PITCH.BALL_RADIUS + 0.02, z: 0 },
          vel: { x: 15, y: -5, z: 0 },
          spin: { x: 0, y: 0, z: 0 },
        });
        stepBallPhysics(ball, 1 / 60, w, false);
        results[w] = Number(ball.vel.x.toFixed(4));
      }
      console.log('METRIC bounce_horizontal_vx_after_1frame:', JSON.stringify(results));
      // (The old rain > clear > snow ordering after ONE frame was sub-millimetre tuning noise that depends on
      //  how the frame is sub-stepped; weather ordering over a whole roll is covered in section 2.)
      for (const w of ['clear', 'rain', 'snow']) {
        expect(results[w]).toBeLessThan(15);
        expect(results[w]).toBeGreaterThan(12);
      }
    });
  });

  describe('2. Rolling Friction Slowdown Comparison', () => {
    it('rain slides furthest, clear is middle, snow stops fastest', () => {
      const weathers: Weather[] = ['clear', 'rain', 'snow'];
      const dt = 1 / 60;
      const metrics: Record<string, { distance: number; stopTime: number; vx1s: number; vx2s: number; vx3s: number; finalSpin: number }> = {};

      for (const w of weathers) {
        const ball = makeBall({
          pos: { x: 0, y: PITCH.BALL_RADIUS, z: 0 },
          vel: { x: 20, y: 0, z: 0 },
          spin: { x: 10, y: 8, z: 5 },
        });
        let stopTime = 0;
        let vx1s = 0;
        let vx2s = 0;
        let vx3s = 0;
        let dist = 0;
        let prevX = ball.pos.x;

        for (let i = 1; i <= 1800; i++) {
          const res = stepBallPhysics(ball, dt, w, false);
          if (Math.abs(ball.pos.x) >= PITCH.HALF_LENGTH + 7 - 0.01) {
            throw new Error(`Ball hit stadium board during friction test in ${w}: x=${ball.pos.x}`);
          }
          expect(res.outType).toBe('none');
          dist += Math.abs(ball.pos.x - prevX);
          prevX = ball.pos.x;
          if (i === 60) vx1s = ball.vel.x;
          if (i === 120) vx2s = ball.vel.x;
          if (i === 180) vx3s = ball.vel.x;
          if (Math.hypot(ball.vel.x, ball.vel.z) === 0 && stopTime === 0) {
            stopTime = i * dt;
            break;
          }
        }
        metrics[w] = {
          distance: Number(dist.toFixed(4)),
          stopTime: Number(stopTime.toFixed(4)),
          vx1s: Number(vx1s.toFixed(4)),
          vx2s: Number(vx2s.toFixed(4)),
          vx3s: Number(vx3s.toFixed(4)),
          finalSpin: Number(Math.hypot(ball.spin.x, ball.spin.y, ball.spin.z).toFixed(6)),
        };
      }

      // Wait: ball starting at x=0 with vx=20 on rain might exceed 59.5? Let's handle cleanly if it threw above!
      console.log('METRIC rolling_friction_vx20:', JSON.stringify(metrics));

      expect(metrics.rain.stopTime).toBeGreaterThan(0);
      expect(metrics.clear.stopTime).toBeGreaterThan(0);
      expect(metrics.snow.stopTime).toBeGreaterThan(0);
      expect(metrics.rain.distance).toBeGreaterThan(metrics.clear.distance);
      expect(metrics.clear.distance).toBeGreaterThan(metrics.snow.distance);
      expect(metrics.rain.stopTime).toBeGreaterThan(metrics.clear.stopTime);
      expect(metrics.clear.stopTime).toBeGreaterThan(metrics.snow.stopTime);
      expect(metrics.rain.vx2s).toBeGreaterThan(metrics.clear.vx2s);
      expect(metrics.clear.vx2s).toBeGreaterThan(metrics.snow.vx2s);
    });

    it('uses v=14 rolling friction test well inside pitch bounds and verifies turf vs air spin decay', () => {
      const weathers: Weather[] = ['clear', 'rain', 'snow'];
      const dt = 1 / 60;
      const metrics: Record<string, { distance: number; stopTime: number; spinAfter1s: number }> = {};
      for (const w of weathers) {
        const ball = makeBall({
          pos: { x: -45, y: PITCH.BALL_RADIUS, z: 0 },
          vel: { x: 14, y: 0, z: 0 },
          spin: { x: 0, y: 10, z: 0 },
        });
        let stopTime = 0;
        let spinAfter1s = 0;
        for (let i = 1; i <= 1800; i++) {
          stepBallPhysics(ball, dt, w, false);
          if (i === 60) spinAfter1s = ball.spin.y;
          if (ball.vel.x === 0 && ball.vel.z === 0) {
            stopTime = i * dt;
            break;
          }
        }
        metrics[w] = {
          distance: Number((ball.pos.x - -45).toFixed(4)),
          stopTime: Number(stopTime.toFixed(4)),
          spinAfter1s: Number(spinAfter1s.toFixed(4)),
        };
      }

      // Compare air spin decay
      const airBall = makeBall({
        pos: { x: 0, y: 40, z: 0 },
        vel: { x: 10, y: 20, z: 0 },
        spin: { x: 0, y: 10, z: 0 },
      });
      for (let i = 0; i < 60; i++) stepBallPhysics(airBall, dt, 'clear', false);

      console.log('METRIC rolling_friction_v14:', JSON.stringify({ ...metrics, airSpinAfter1s: Number(airBall.spin.y.toFixed(4)) }));

      expect(metrics.rain.distance).toBeGreaterThan(metrics.clear.distance);
      expect(metrics.clear.distance).toBeGreaterThan(metrics.snow.distance);
      expect(metrics.clear.spinAfter1s).toBeLessThan(airBall.spin.y);
      // Roll spin decay: (1 - 2.1*dt)^60 ~ e^-2.1 = 0.1225 => ~1.22
      expect(metrics.clear.spinAfter1s).toBeCloseTo(10 * Math.exp(-PHYSICS.ROLL_SPIN_DECAY), 1);
      // Air spin decay: ~ e^-0.48 = 0.6188 => ~6.19
      expect(airBall.spin.y).toBeCloseTo(10 * Math.exp(-PHYSICS.AIR_SPIN_DECAY), 1);
    });
  });

  describe('3. Air Drag Monotonic Speed Reduction', () => {
    it('monotonically decreases horizontal speed in flight across all weather types', () => {
      const weathers: Weather[] = ['clear', 'rain', 'snow'];
      const dt = 1 / 60;
      const summary: Record<string, { startH: number; endH: number; minDelta: number; maxDelta: number; monotonic: boolean }> = {};

      for (const w of weathers) {
        const ball = makeBall({
          pos: { x: -45, y: 60, z: 0 },
          vel: { x: 35, y: 15, z: 10 },
          spin: { x: 0, y: 0, z: 0 },
        });
        const startH = Math.hypot(ball.vel.x, ball.vel.z);
        let prevH = startH;
        let monotonic = true;
        let minDelta = Infinity;
        let maxDelta = -Infinity;

        for (let i = 0; i < 120; i++) {
          stepBallPhysics(ball, dt, w, false);
          const curH = Math.hypot(ball.vel.x, ball.vel.z);
          const delta = curH - prevH;
          if (delta > minDelta) { /* noop */ }
          minDelta = Math.min(minDelta, delta);
          maxDelta = Math.max(maxDelta, delta);
          if (curH > prevH) monotonic = false;
          prevH = curH;
        }
        summary[w] = {
          startH: Number(startH.toFixed(4)),
          endH: Number(prevH.toFixed(4)),
          minDelta: Number(minDelta.toFixed(6)),
          maxDelta: Number(maxDelta.toFixed(6)),
          monotonic,
        };
        expect(monotonic).toBe(true);
        expect(prevH).toBeLessThan(startH);
      }

      console.log('METRIC air_drag_horizontal:', JSON.stringify(summary));
      expect(summary.snow.endH).toBeLessThan(summary.rain.endH);
      expect(summary.rain.endH).toBeLessThan(summary.clear.endH);
    });

    it('monotonically reduces total speed during vertical ascent and keeps drag factor >= 0 at MAX_BALL_SPEED & max safeDt', () => {
      const ball = makeBall({
        pos: { x: 0, y: 5, z: 0 },
        vel: { x: 0, y: 38, z: 0 },
      });
      let prevSpeed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
      let monotonicAscent = true;
      let ticks = 0;
      while (ball.vel.y > 0 && ticks < 400) {
        stepBallPhysics(ball, 1 / 60, 'clear', false);
        const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
        // On the frame that passes the apex |v| legitimately grows again (vy goes +0.06 -> -0.10).
        if (ball.vel.y > 0 && speed > prevSpeed) monotonicAscent = false;
        prevSpeed = speed;
        ticks++;
      }
      expect(monotonicAscent).toBe(true);

      // Verify single max-speed step in snow at safeDt=0.05 never inverts velocity
      const fastBall = makeBall({
        pos: { x: 0, y: 50, z: 0 },
        vel: { x: PHYSICS.MAX_BALL_SPEED, y: 0, z: 0 },
      });
      stepBallPhysics(fastBall, 0.05, 'snow', false);
      expect(fastBall.vel.x).toBeGreaterThan(0);
      expect(fastBall.vel.x).toBeLessThan(PHYSICS.MAX_BALL_SPEED);
      console.log('METRIC air_drag_max_step_snow:', JSON.stringify({ vxAfter: Number(fastBall.vel.x.toFixed(4)), ascentTicks: ticks }));
    });
  });

  describe('4. Magnus Effect (Lateral Curve & Topspin/Backspin)', () => {
    it('spin.y bends shots symmetrically left/right in XZ plane along +X', () => {
      const run = (spinY: number) => {
        const ball = makeBall({
          pos: { x: 0, y: 2.0, z: 0 },
          vel: { x: 28, y: 6, z: 0 },
          spin: { x: 0, y: spinY, z: 0 },
        });
        for (let i = 0; i < 60; i++) stepBallPhysics(ball, 1 / 60, 'clear', false);
        return { x: ball.pos.x, y: ball.pos.y, z: ball.pos.z };
      };

      const none = run(0);
      const pos = run(+6);
      const neg = run(-6);
      console.log('METRIC magnus_lateral_spinY:', JSON.stringify({ none, pos, neg }));

      expect(Math.abs(none.z)).toBeLessThan(1e-9);
      // Right-hand cross product: (0, +wy, 0) x (vx, 0, 0) = (0, 0, -wy*vx) => bends toward -Z
      expect(pos.z).toBeLessThan(-1.0);
      // Negative spinY bends toward +Z
      expect(neg.z).toBeGreaterThan(1.0);
      // Symmetry
      expect(Math.abs(pos.z + neg.z)).toBeLessThan(1e-4);
    });

    it('spin.x dips/lifts trajectory when traveling along +Z', () => {
      const run = (spinX: number) => {
        const ball = makeBall({
          pos: { x: 0, y: 2.0, z: 0 },
          vel: { x: 0, y: 6, z: 28 },
          spin: { x: spinX, y: 0, z: 0 },
        });
        for (let i = 0; i < 45; i++) stepBallPhysics(ball, 1 / 60, 'clear', false);
        return { x: ball.pos.x, y: ball.pos.y, z: ball.pos.z };
      };

      const none = run(0);
      const topspin = run(+6);
      const backspin = run(-6);
      console.log('METRIC magnus_dip_lift_along_Z:', JSON.stringify({ none, topspin, backspin }));

      // Along +Z: ay = m * (-spin.x * vel.z) => +spin.x dips downward, -spin.x lifts upward
      expect(topspin.y).toBeLessThan(none.y - 0.5);
      expect(backspin.y).toBeGreaterThan(none.y + 0.5);
    });

    it('BUG: kickBall spinX (documented as "topspin/dip") dips/lifts shots toward goal instead of drifting them sideways', () => {
      // types.ts: "spin: angular velocity rad/s (wy = side curl, wx = topspin/dip)". Engine passes spinX
      // for shots/free kicks (engine.ts:821-822, 1304) but kicks travel along ±X, so a world-X angular
      // velocity is rifle spin: no dip at all, only sideways drift (az = m * wx * vy).
      const run = (dir: 1 | -1, spinX: number) => {
        const s = newMatch('spectate');
        const kicker = s.players.find((q) => q.team === 'home' && q.assignedPosition !== 'GK')!;
        s.ball.pos = { x: dir * 20, y: PITCH.BALL_RADIUS, z: 0 };
        kickBall(s, kicker, dir * PITCH.HALF_LENGTH, 0, 26.5, 6.4, 0, spinX, 'shot');
        const b = cloneBall(s.ball);
        for (let i = 0; i < 50; i++) stepBallPhysics(b, 1 / 60, 'clear', false);
        return b.pos;
      };
      for (const dir of [1, -1] as const) {
        const a = run(dir, -3.5);
        const c = run(dir, +3.5);
        const yDiff = Math.abs(a.y - c.y);
        const lateral = Math.max(Math.abs(a.z), Math.abs(c.z));
        expect(yDiff).toBeGreaterThan(0.1); // actual: 0.000
        expect(lateral).toBeLessThan(0.05); // actual: ~0.15 m sideways
      }
    });

    it('suppresses Magnus effect while rolling on turf and when speed <= 2.0', () => {
      const grounded = makeBall({
        pos: { x: 0, y: PITCH.BALL_RADIUS, z: 0 },
        vel: { x: 15, y: 0, z: 0 },
        spin: { x: 0, y: 10, z: 0 },
      });
      for (let i = 0; i < 60; i++) stepBallPhysics(grounded, 1 / 60, 'clear', false);
      expect(Math.abs(grounded.pos.z)).toBeLessThan(1e-9);

      const slowAir = makeBall({
        pos: { x: 0, y: 20, z: 0 },
        vel: { x: 1.5, y: 0, z: 0 },
        spin: { x: 0, y: 15, z: 0 },
      });
      stepBallPhysics(slowAir, 1 / 60, 'clear', false);
      expect(Math.abs(slowAir.pos.z)).toBeLessThan(1e-9);
    });

    it('Magnus integration with the strongest spins the engine uses (6.5 curl, 3.5 top) never exceeds MAX_BALL_SPEED', () => {
      for (const dt of [1 / 144, 1 / 60, 1 / 30, 0.05]) {
        const ball = makeBall({
          pos: { x: 0, y: 10, z: 0 },
          vel: { x: PHYSICS.MAX_BALL_SPEED, y: 3, z: 0 },
          spin: { x: -3.5, y: 6.5, z: 0 },
        });
        for (let i = 0; i < 20; i++) {
          stepBallPhysics(ball, dt, 'clear', false);
          expect(Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z)).toBeLessThanOrEqual(PHYSICS.MAX_BALL_SPEED + 1e-9);
        }
      }
    });

    it('BUG: a finesse shot curls the same way relative to the goal in both halves (mirror symmetry)', () => {
      // Mirror-image shots (attack +X aiming z=+2.4 vs attack -X aiming z=-2.4) must give mirror-image
      // trajectories. engine.ts:1303 picks the curl sign from targetZ only, ignoring attack direction, so
      // the shot bends away from goal in one half and into the middle in the other.
      const a = humanShot(1, 0.8, true);
      const b = humanShot(-1, -0.8, true);
      for (let i = 0; i < 40; i++) {
        stepBallPhysics(a, 1 / 60, 'clear', false);
        stepBallPhysics(b, 1 / 60, 'clear', false);
      }
      expect(a.pos.x).toBeCloseTo(-b.pos.x, 0);
      expect(Math.abs(a.pos.z + b.pos.z)).toBeLessThan(0.25); // actual: 3.06 vs -0.45
    });

    it('plain (non-finesse) shots are mirror symmetric between halves', () => {
      const a = humanShot(1, 0.8, false);
      const b = humanShot(-1, -0.8, false);
      for (let i = 0; i < 40; i++) {
        stepBallPhysics(a, 1 / 60, 'clear', false);
        stepBallPhysics(b, 1 / 60, 'clear', false);
      }
      expect(Math.abs(a.pos.z + b.pos.z)).toBeLessThan(0.25);
      expect(Math.abs(a.pos.x + b.pos.x)).toBeLessThan(0.25);
    });

    it('BUG: corner kicks swing the same way (in- or out-swinger) at both ends of the pitch', () => {
      // engine.ts:812 picks spin from the corner side only: at the +X end every corner swings in towards
      // goal, at the -X end every corner swings away from it.
      const swing = (attackDir: 1 | -1, side: 1 | -1) => {
        const s = newMatch('spectate', 777);
        s.homeAttackDir = attackDir;
        triggerSetPiece(s, 'corner', 'home', { x: attackDir * 52, y: 0, z: side * 30 });
        let guard = 0;
        while (guard++ < 600 && !(s.ball.ownerId === null && Math.hypot(s.ball.vel.x, s.ball.vel.z) > 5)) {
          stepMatch(s, 1 / 60, createEmptyInput());
        }
        const b = cloneBall(s.ball);
        const p0 = { ...b.pos };
        const v0 = { ...b.vel };
        for (let k = 0; k < 45; k++) stepBallPhysics(b, 1 / 60, 'clear', false);
        const t = (b.pos.z - p0.z) / v0.z;
        const straightX = p0.x + v0.x * t;
        return (b.pos.x - straightX) * attackDir; // >0: bends toward the goal line (in-swinger)
      };
      const plusEnd = [swing(1, 1), swing(1, -1)];
      const minusEnd = [swing(-1, 1), swing(-1, -1)];
      for (let i = 0; i < 2; i++) {
        expect(Math.sign(plusEnd[i])).toBe(Math.sign(minusEnd[i])); // actual: +1.07 vs -1.07
      }
    });
  });

  describe('5. High-Speed Shot Tunneling Check (Posts & Crossbar)', () => {
    it('regression: no tunneling through vertical posts or crossbar at in-game frame times (1/60..0.05 s) and speeds up to 42 m/s', () => {
      const speeds = [9, 15, 18, 25, 35, 42];
      const dts = [1 / 60, 1 / 30, 0.05];
      const targets = [
        { name: 'right-post-posZ', goalSign: 1, z: PITCH.GOAL_HALF_WIDTH, y: 1.2 },
        { name: 'right-post-negZ', goalSign: 1, z: -PITCH.GOAL_HALF_WIDTH, y: 1.2 },
        { name: 'left-post-posZ', goalSign: -1, z: PITCH.GOAL_HALF_WIDTH, y: 1.2 },
        { name: 'right-crossbar', goalSign: 1, z: 0, y: PITCH.GOAL_HEIGHT },
        { name: 'left-crossbar', goalSign: -1, z: 0, y: PITCH.GOAL_HEIGHT },
      ];

      const failures: Array<{ target: string; speed: number; dt: number; startDist: number; endX: number; endVx: number }> = [];
      let totalTrials = 0;

      for (const dt of dts) {
        for (const speed of speeds) {
          for (const tgt of targets) {
            // Sweep 20 starting distances spanning > 1 full frame travel distance to eliminate luck
            for (let k = 0; k < 20; k++) {
              totalTrials++;
              const startDist = 1.5 + k * 0.05;
              const startX = tgt.goalSign * (PITCH.HALF_LENGTH - startDist);
              // Compensate slightly for gravity over flight time for crossbar shots so ball hits crossbar center
              const flightT = startDist / speed;
              const startY = tgt.name.includes('crossbar')
                ? tgt.y + 0.5 * PHYSICS.GRAVITY * flightT * flightT
                : tgt.y;

              const ball = makeBall({
                pos: { x: startX, y: startY, z: tgt.z },
                vel: { x: tgt.goalSign * speed, y: 0, z: 0 },
              });

              let hit = false;
              let tunneled = false;
              for (let step = 0; step < Math.ceil(3.0 / (speed * dt)) + 5; step++) {
                const res = stepBallPhysics(ball, dt, 'clear', false);
                if (res.postHit) {
                  hit = true;
                  break;
                }
                if (tgt.goalSign * ball.pos.x > PITCH.HALF_LENGTH + PITCH.POST_RADIUS + PITCH.BALL_RADIUS) {
                  tunneled = true;
                  break;
                }
              }
              if (tunneled && !hit) {
                failures.push({
                  target: tgt.name,
                  speed,
                  dt: Number(dt.toFixed(4)),
                  startDist: Number(startDist.toFixed(2)),
                  endX: Number(ball.pos.x.toFixed(3)),
                  endVx: Number(ball.vel.x.toFixed(3)),
                });
              }
            }
          }
        }
      }

      // Summarize failures by (speed, dt)
      const byCombo: Record<string, number> = {};
      for (const f of failures) {
        const key = `speed=${f.speed}_dt=${f.dt}`;
        byCombo[key] = (byCombo[key] || 0) + 1;
      }
      console.log('METRIC tunneling_summary:', JSON.stringify({ totalTrials, totalTunneled: failures.length, byCombo, sample: failures.slice(0, 5) }));
      expect(failures.length).toBe(0); // actual: 544 / 1800
    });

    it('regression: a 30 m/s shot that clips the inside of the post at 60 fps goes straight through it (undeflected goal, no woodwork)', () => {
      // Ball centre passes 0.17 m from the post axis (contact distance is 0.195 m), so it must touch the post.
      const ref = makeBall({ pos: { x: 45, y: 1.2, z: PITCH.GOAL_HALF_WIDTH - 0.17 }, vel: { x: 30, y: 2, z: 0 } });
      let refPost = false;
      for (let i = 0; i < 4000 && !refPost; i++) refPost = stepBallPhysics(ref, 1 / 2000, 'clear', true).postHit;
      expect(refPost).toBe(true); // fine time step: hits the post

      const ball = makeBall({ pos: { x: 45, y: 1.2, z: PITCH.GOAL_HALF_WIDTH - 0.17 }, vel: { x: 30, y: 2, z: 0 } });
      let postHit = false;
      let goal: string | null = null;
      for (let i = 0; i < 120 && !postHit && !goal; i++) {
        const r = stepBallPhysics(ball, 1 / 60, 'clear', true);
        postHit = r.postHit;
        goal = r.goalSide;
      }
      // A post-and-in is fine, but the post must be hit and must deflect the ball
      expect(postHit).toBe(true); // actual: false - ball is given as a goal with vel.z still 0
      expect(Math.abs(ball.vel.z)).toBeGreaterThan(2);
    });

    it('regression: ball trajectories do not depend on frame rate (144 / 60 / 30 fps give the same lob)', () => {
      const run = (dt: number) => {
        const lob = makeBall({ pos: { x: -40, y: PITCH.BALL_RADIUS, z: 0 }, vel: { x: 20, y: 9, z: 0 }, spin: { x: 0, y: 4, z: 0 } });
        const steps = Math.round(6 / dt);
        for (let i = 0; i < steps; i++) stepBallPhysics(lob, dt, 'clear', false);
        return lob.pos;
      };
      const ref = run(1 / 144);
      const diffs = [1 / 60, 1 / 30].map((dt) => {
        const p = run(dt);
        return Math.hypot(p.x - ref.x, p.z - ref.z);
      });
      console.log('METRIC lob_framerate_diff_m (60fps, 30fps):', JSON.stringify(diffs));
      // actual: ~0.5 m at 60 fps and ~1.1 m at 30 fps from the same kick
      for (const d of diffs) expect(d).toBeLessThan(0.25);
    });

    it('rolling pass distance is frame-rate independent', () => {
      const run = (dt: number) => {
        const b = makeBall({ pos: { x: -40, y: PITCH.BALL_RADIUS, z: 0 }, vel: { x: 18, y: 0, z: 0 } });
        const steps = Math.round(6 / dt);
        for (let i = 0; i < steps; i++) stepBallPhysics(b, dt, 'clear', false);
        return b.pos.x;
      };
      const ref = run(1 / 144);
      for (const dt of [1 / 60, 1 / 30, 0.05]) expect(Math.abs(run(dt) - ref)).toBeLessThan(0.3);
    });
  });

  describe('6. Goalpost & Crossbar Cylinder Reflection & Cooldown', () => {
    it('reflects off right and left vertical posts (front, back, and angled)', () => {
      const rSum = PITCH.BALL_RADIUS + PITCH.POST_RADIUS;
      // Head-on front hit on right top post (+52.5, 1.2, +3.66)
      const frontRight = makeBall({
        pos: { x: PITCH.HALF_LENGTH - rSum - 0.05, y: 1.2, z: PITCH.GOAL_HALF_WIDTH },
        vel: { x: 20, y: 0, z: 0 },
      });
      const res1 = stepBallPhysics(frontRight, 1 / 60, 'clear', false);
      expect(res1.postHit).toBe(true);
      expect(frontRight.vel.x).toBeLessThan(-10);
      expect(res1.hitSpeed).toBeGreaterThan(18);
      expect(Math.hypot(frontRight.pos.x - PITCH.HALF_LENGTH, frontRight.pos.z - PITCH.GOAL_HALF_WIDTH)).toBeGreaterThanOrEqual(rSum);

      // Back hit on left bottom post (-52.5, 1.2, -3.66)
      const backLeft = makeBall({
        pos: { x: -PITCH.HALF_LENGTH - rSum - 0.05, y: 1.2, z: -PITCH.GOAL_HALF_WIDTH },
        vel: { x: 20, y: 0, z: 0 },
      });
      const res2 = stepBallPhysics(backLeft, 1 / 60, 'clear', false);
      expect(res2.postHit).toBe(true);
      expect(backLeft.vel.x).toBeLessThan(-10);

      // Angled glancing hit off right bottom post
      const angled = makeBall({
        pos: { x: PITCH.HALF_LENGTH - 0.14, y: 1.2, z: -PITCH.GOAL_HALF_WIDTH + 0.14 },
        vel: { x: 15, y: 0, z: -15 },
      });
      const res3 = stepBallPhysics(angled, 1 / 120, 'clear', false);
      expect(res3.postHit).toBe(true);
      expect(angled.vel.x).toBeLessThan(0);
      expect(angled.vel.z).toBeGreaterThan(0);

      // Crossbar reflection ratio verification (e = 0.72)
      const cross = makeBall({
        pos: { x: PITCH.HALF_LENGTH - rSum - 0.02, y: PITCH.GOAL_HEIGHT, z: 0 },
        vel: { x: 25, y: 0, z: 0 },
      });
      const resCross = stepBallPhysics(cross, 1 / 120, 'clear', false);
      expect(resCross.postHit).toBe(true);
      expect(cross.vel.x).toBeLessThan(-15);
      const ratio = Math.abs(cross.vel.x) / resCross.hitSpeed;
      console.log('METRIC post_reflection:', JSON.stringify({
        frontRightVxAfter: Number(frontRight.vel.x.toFixed(4)),
        frontRightHitSpeed: Number(res1.hitSpeed.toFixed(4)),
        crossVxAfter: Number(cross.vel.x.toFixed(4)),
        crossHitSpeed: Number(resCross.hitSpeed.toFixed(4)),
        crossRestitutionMeasured: Number(ratio.toFixed(4)),
        expectedPostRestitution: 0.72,
      }));
      expect(ratio).toBeCloseTo(0.72, 2);
    });

    it('reflects off crossbar from top and underside', () => {
      const rSum = PITCH.BALL_RADIUS + PITCH.POST_RADIUS;
      const topHit = makeBall({
        pos: { x: PITCH.HALF_LENGTH, y: PITCH.GOAL_HEIGHT + rSum + 0.02, z: 0 },
        vel: { x: 0, y: -12, z: 0 },
      });
      const rTop = stepBallPhysics(topHit, 1 / 60, 'clear', false);
      expect(rTop.postHit).toBe(true);
      expect(topHit.vel.y).toBeGreaterThan(5);

      const underHit = makeBall({
        pos: { x: PITCH.HALF_LENGTH, y: PITCH.GOAL_HEIGHT - rSum - 0.02, z: 0 },
        vel: { x: 0, y: 12, z: 0 },
      });
      const rUnder = stepBallPhysics(underHit, 1 / 60, 'clear', false);
      expect(rUnder.postHit).toBe(true);
      expect(underHit.vel.y).toBeLessThan(-5);
    });

    it('enforces 0.2s postHitCooldown to prevent audio/event spam while still reflecting physically', () => {
      const rSum = PITCH.BALL_RADIUS + PITCH.POST_RADIUS;
      const aim = (b: BallState) => {
        b.pos = { x: PITCH.HALF_LENGTH - rSum - 0.02, y: 1.2, z: PITCH.GOAL_HALF_WIDTH };
        b.vel = { x: 18, y: 0, z: 0 };
      };
      const ball = makeBall();
      aim(ball);
      const first = stepBallPhysics(ball, 1 / 60, 'clear', false);
      expect(first.postHit).toBe(true);
      expect(ball.postHitCooldown).toBeCloseTo(0.2, 4);

      // Re-aim during cooldown: no new event, but the ball still bounces off physically
      aim(ball);
      const spam = stepBallPhysics(ball, 1 / 60, 'clear', false);
      expect(spam.postHit).toBe(false);
      expect(ball.vel.x).toBeLessThan(-8);

      // Let the cooldown run out (ball parked far away), then the next hit is reported again
      for (let i = 0; i < 15; i++) {
        ball.pos = { x: 0, y: 5, z: 0 };
        ball.vel = { x: 0, y: 0, z: 0 };
        stepBallPhysics(ball, 1 / 60, 'clear', false);
      }
      expect(ball.postHitCooldown).toBe(0);
      aim(ball);
      expect(stepBallPhysics(ball, 1 / 60, 'clear', false).postHit).toBe(true);
    });

    it('ball hitting the post/crossbar joint head-on bounces back into play', () => {
      const rSum = PITCH.BALL_RADIUS + PITCH.POST_RADIUS;
      const corner = makeBall({
        pos: { x: PITCH.HALF_LENGTH - rSum - 0.01, y: PITCH.GOAL_HEIGHT, z: PITCH.GOAL_HALF_WIDTH },
        vel: { x: 25, y: 0, z: 0 },
      });
      const res = stepBallPhysics(corner, 1 / 120, 'clear', false);
      console.log('METRIC post_crossbar_corner:', JSON.stringify({ hit: res.postHit, vxAfter: Number(corner.vel.x.toFixed(4)), posAfter: corner.pos }));
      // Ball hitting front of corner MUST bounce back toward -X, NOT pass forward into +X!
      expect(res.postHit).toBe(true);
      expect(corner.vel.x).toBeLessThan(-10);
    });

  });

  describe('7. Boundary Clamp, Goal Detection & Net Containment', () => {
    it('clamps ball inside stadium deck when allowGoalAndOut=false or outOfBoundsCooldown>0', () => {
      const hardX = PITCH.HALF_LENGTH + 7; // 59.5
      const hardZ = PITCH.HALF_WIDTH + 6;  // 40.0

      const testDirs = [
        { pos: { x: hardX - 0.1, y: 1, z: 0 }, vel: { x: 40, y: 0, z: 0 }, axis: 'x' as const, sign: 1 },
        { pos: { x: -hardX + 0.1, y: 1, z: 0 }, vel: { x: -40, y: 0, z: 0 }, axis: 'x' as const, sign: -1 },
        { pos: { x: 0, y: 1, z: hardZ - 0.1 }, vel: { x: 0, y: 0, z: 40 }, axis: 'z' as const, sign: 1 },
        { pos: { x: 0, y: 1, z: -hardZ + 0.1 }, vel: { x: 0, y: 0, z: -40 }, axis: 'z' as const, sign: -1 },
      ];

      for (const td of testDirs) {
        const ball = makeBall({ pos: { ...td.pos }, vel: { ...td.vel } });
        stepBallPhysics(ball, 0.05, 'clear', false);
        expect(Math.abs(ball.pos.x)).toBeLessThanOrEqual(hardX);
        expect(Math.abs(ball.pos.z)).toBeLessThanOrEqual(hardZ);
        expect(Math.sign(ball.vel[td.axis])).toBe(-td.sign);
        expect(isBallFinite(ball)).toBe(true);
      }

      // With outOfBoundsCooldown > 0 and allowGoalAndOut = true
      const cooled = makeBall({
        pos: { x: 100, y: 1, z: -100 },
        vel: { x: 20, y: 0, z: -20 },
        outOfBoundsCooldown: 1.0,
      });
      const cooledRes = stepBallPhysics(cooled, 1 / 60, 'clear', true);
      expect(cooledRes.outType).toBe('none');
      expect(Math.abs(cooled.pos.x)).toBeLessThanOrEqual(hardX);
      expect(Math.abs(cooled.pos.z)).toBeLessThanOrEqual(hardZ);
      expect(cooled.vel.x).toBeLessThan(0); // bounced back off the boards
      expect(cooled.vel.z).toBeGreaterThan(0);
    });

    it('detects left/right goals, goal-line outs, and touchline outs cleanly', () => {
      // Right goal
      const rGoal = makeBall({ pos: { x: 52.3, y: 1.0, z: 0.5 }, vel: { x: 25, y: 0, z: 0 } });
      const rRes = stepBallPhysics(rGoal, 1 / 60, 'clear', true);
      expect(rRes.goalSide).toBe('right');
      expect(rGoal.netRipple).toBe(1.0);

      // Left goal
      const lGoal = makeBall({ pos: { x: -52.3, y: 1.0, z: -0.5 }, vel: { x: -25, y: 0, z: 0 } });
      const lRes = stepBallPhysics(lGoal, 1 / 60, 'clear', true);
      expect(lRes.goalSide).toBe('left');
      expect(lGoal.netRipple).toBe(1.0);

      // Miss wide -> goal-line-right
      const wide = makeBall({ pos: { x: 52.4, y: 1.0, z: 6.0 }, vel: { x: 25, y: 0, z: 0 } });
      expect(stepBallPhysics(wide, 1 / 60, 'clear', true).outType).toBe('goal-line-right');

      // Touchline out
      const touch = makeBall({ pos: { x: 0, y: 1.0, z: 33.9 }, vel: { x: 0, y: 0, z: 20 } });
      expect(stepBallPhysics(touch, 1 / 60, 'clear', true).outType).toBe('touchline');
    });

    it('ball partly on the touchline is still in play; whole ball over is out', () => {
      const onLine = makeBall({ pos: { x: 0, y: PITCH.BALL_RADIUS, z: PITCH.HALF_WIDTH + 0.05 }, vel: { x: 0, y: 0, z: 0.01 } });
      expect(stepBallPhysics(onLine, 1 / 60, 'clear', true).outType).toBe('none');
      const over = makeBall({ pos: { x: 0, y: PITCH.BALL_RADIUS, z: -(PITCH.HALF_WIDTH + PITCH.BALL_RADIUS + 0.01) }, vel: { x: 0, y: 0, z: -0.5 } });
      expect(stepBallPhysics(over, 1 / 60, 'clear', true).outType).toBe('touchline');
    });

    it('regression: a goal is only given once the WHOLE ball has crossed the goal line (Law 10)', () => {
      // physics.ts:160/171 award the goal when the centre is 0.65 * radius past the line (comment says
      // "fully crosses"), i.e. while 4 cm of the ball is still on the line.
      for (const sign of [1, -1]) {
        const b = makeBall({
          pos: { x: sign * (PITCH.HALF_LENGTH + PITCH.BALL_RADIUS * 0.5), y: 0.5, z: 0 },
          vel: { x: sign * 1.2, y: 0, z: 0 }, // moves 0.02 m this frame -> centre ends ~0.08 m past the line
        });
        const r = stepBallPhysics(b, 1 / 60, 'clear', true);
        expect(Math.abs(b.pos.x) - PITCH.HALF_LENGTH).toBeLessThan(PITCH.BALL_RADIUS); // ball still touching the line
        expect(r.goalSide).toBeNull(); // actual: goal awarded
      }
    });

    it('shot over the crossbar is a goal-line out, not a goal; shot off the outside of the post is not a goal', () => {
      const high = makeBall({ pos: { x: 51, y: 2.9, z: 0 }, vel: { x: 25, y: 0, z: 0 } });
      let r = stepBallPhysics(high, 1 / 60, 'clear', true);
      for (let i = 0; i < 20 && r.outType === 'none' && !r.goalSide; i++) r = stepBallPhysics(high, 1 / 60, 'clear', true);
      expect(r.goalSide).toBeNull();
      expect(r.outType).toBe('goal-line-right');

      const outside = makeBall({ pos: { x: 50, y: 1.0, z: PITCH.GOAL_HALF_WIDTH + 0.12 }, vel: { x: 12, y: 0, z: 0 } });
      let goal = false;
      let hit = false;
      for (let i = 0; i < 60; i++) {
        const rr = stepBallPhysics(outside, 1 / 60, 'clear', true);
        hit ||= rr.postHit;
        if (rr.goalSide) goal = true;
        if (rr.outType !== 'none') break;
      }
      expect(hit).toBe(true);
      expect(goal).toBe(false);
    });

    it('ground shot crossing between the posts is a goal at both ends and the ball then stays in the net', () => {
      for (const sign of [1, -1] as const) {
        const b = makeBall({ pos: { x: sign * 45, y: PITCH.BALL_RADIUS, z: 1.0 }, vel: { x: sign * 20, y: 0, z: 0 } });
        let goalSide: string | null = null;
        for (let i = 0; i < 120 && !goalSide; i++) goalSide = stepBallPhysics(b, 1 / 60, 'clear', true).goalSide;
        expect(goalSide).toBe(sign === 1 ? 'right' : 'left');
        b.inGoal = sign === 1 ? 'away' : 'home';
        for (let i = 0; i < 300; i++) {
          const r = stepBallPhysics(b, 1 / 60, 'clear', true);
          expect(r.outType).toBe('none');
          expect(r.goalSide).toBeNull();
        }
        expect(Math.abs(b.pos.x)).toBeGreaterThan(PITCH.HALF_LENGTH);
        expect(Math.abs(b.pos.z)).toBeLessThan(PITCH.GOAL_HALF_WIDTH);
      }
    });

    it('constrains ball strictly inside goal net over 500 ticks when inGoal is set', () => {
      for (const side of ['home', 'away'] as const) {
        const sign = side === 'home' ? -1 : 1;
        const ball = makeBall({
          pos: { x: sign * (PITCH.HALF_LENGTH + 1.0), y: 1.2, z: 0 },
          vel: { x: sign * 35, y: 18, z: 20 },
          inGoal: side,
        });
        for (let i = 0; i < 500; i++) {
          stepBallPhysics(ball, 1 / 60, 'clear', true);
          expect(isBallFinite(ball)).toBe(true);
          expect(Math.abs(ball.pos.x)).toBeLessThanOrEqual(PITCH.HALF_LENGTH + PITCH.GOAL_DEPTH - PITCH.BALL_RADIUS + 1e-6);
          expect(Math.abs(ball.pos.x)).toBeGreaterThanOrEqual(PITCH.HALF_LENGTH + PITCH.BALL_RADIUS * 0.2 - 1e-6);
          expect(Math.abs(ball.pos.z)).toBeLessThanOrEqual(PITCH.GOAL_HALF_WIDTH - PITCH.BALL_RADIUS + 1e-6);
          expect(ball.pos.y).toBeLessThanOrEqual(PITCH.GOAL_HEIGHT - PITCH.BALL_RADIUS + 1e-6);
          expect(ball.pos.y).toBeGreaterThanOrEqual(PITCH.BALL_RADIUS - 1e-6);
        }
      }
    });
  });

  describe('8. 50,000-Tick Stress Test & Adversarial NaN/Infinity Injection', () => {
    it('survives 50,000 ticks with random extreme velocities, spins, weather, and NaN/Inf state injection with ZERO NaN/Infinity', () => {
      const rng = createRng(20260101);
      const weathers: Weather[] = ['clear', 'rain', 'snow'];
      const ball = makeBall();
      let nonFiniteCount = 0;
      let maxObservedSpeed = 0;
      let maxObservedY = 0;
      let nanInjections = 0;
      let infInjections = 0;
      let extremeSpinInjections = 0;

      for (let i = 0; i < 50_000; i++) {
        const w = weathers[i % 3];
        const allowGoalAndOut = i % 2 === 0;
        const dtOptions = [0, 0.001, 1 / 120, 1 / 60, 1 / 30, 0.05, 0.5];
        const dt = dtOptions[Math.floor(rng() * dtOptions.length)];

        // Inject extreme/corrupt states every 20 ticks
        if (i % 20 === 0) {
          const mode = Math.floor(rng() * 6);
          if (mode === 0) {
            ball.vel.x = (rng() * 2 - 1) * 1e6;
            ball.vel.y = (rng() * 2 - 1) * 1e6;
            ball.vel.z = (rng() * 2 - 1) * 1e6;
          } else if (mode === 1) {
            ball.spin.x = (rng() * 2 - 1) * 1e4;
            ball.spin.y = (rng() * 2 - 1) * 1e4;
            ball.spin.z = (rng() * 2 - 1) * 1e4;
            extremeSpinInjections++;
          } else if (mode === 2) {
            ball.pos.x = rng() < 0.5 ? NaN : Infinity;
            ball.pos.y = -Infinity;
            ball.pos.z = NaN;
            nanInjections++;
          } else if (mode === 3) {
            ball.vel.x = NaN;
            ball.vel.y = Infinity;
            ball.vel.z = -Infinity;
            infInjections++;
          } else if (mode === 4) {
            ball.spin.x = Infinity;
            ball.spin.y = NaN;
            ball.spin.z = -Infinity;
            nanInjections++;
          } else {
            ball.pos.x = (rng() * 2 - 1) * 1e5;
            ball.pos.y = -500;
            ball.pos.z = (rng() * 2 - 1) * 1e5;
          }
        }

        if (i % 500 === 0) {
          ball.inGoal = rng() < 0.33 ? 'home' : rng() < 0.5 ? 'away' : null;
        }
        if (i % 700 === 0) {
          ball.ownerId = rng() < 0.1 ? 'p1' : null;
        }

        const res = stepBallPhysics(ball, dt, w, allowGoalAndOut);
        // dt = 0 returns early without touching the ball (the game loop never sends dt < 0.001), so a
        // freshly injected NaN legitimately survives a zero-length step; check every step that advances time.
        if (dt > 0 && (!isBallFinite(ball) || !Number.isFinite(res.hitSpeed))) {
          nonFiniteCount++;
        }
        const spd = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
        if (Number.isFinite(spd) && spd > maxObservedSpeed) maxObservedSpeed = spd;
        if (Number.isFinite(ball.pos.y) && ball.pos.y > maxObservedY) maxObservedY = ball.pos.y;
      }

      console.log('METRIC stress_50k:', JSON.stringify({
        ticks: 50_000,
        nonFiniteCount,
        nanInjections,
        infInjections,
        extremeSpinInjections,
        maxObservedSpeed: Number(maxObservedSpeed.toFixed(2)),
        maxObservedY: Number(maxObservedY.toFixed(2)),
      }));
      expect(nonFiniteCount).toBe(0);
    });

    it('regression: invalid dt (NaN, -10, -Infinity) must not corrupt ball state or wind cooldowns backwards', () => {
      const bNaN = makeBall({ pos: { x: 1, y: 2, z: 3 }, vel: { x: 5, y: 0, z: 0 }, postHitCooldown: 0.2, outOfBoundsCooldown: 0.1, netRipple: 0.5 });
      stepBallPhysics(bNaN, NaN, 'clear', false);
      console.log('METRIC dt_NaN:', JSON.stringify({ pos: bNaN.pos, vel: bNaN.vel, postHitCooldown: bNaN.postHitCooldown, outOfBoundsCooldown: bNaN.outOfBoundsCooldown, netRipple: bNaN.netRipple }));

      const bNeg = makeBall({ postHitCooldown: 0.2, outOfBoundsCooldown: 0.1, netRipple: 0.5 });
      stepBallPhysics(bNeg, -10, 'clear', false);
      console.log('METRIC dt_neg10:', JSON.stringify({ postHitCooldown: bNeg.postHitCooldown, outOfBoundsCooldown: bNeg.outOfBoundsCooldown, netRipple: bNeg.netRipple }));

      const bNegInf = makeBall({ postHitCooldown: 0.2 });
      stepBallPhysics(bNegInf, -Infinity, 'clear', false);
      console.log('METRIC dt_negInf:', JSON.stringify({ postHitCooldown: bNegInf.postHitCooldown }));

      expect(isBallFinite(bNaN)).toBe(true);
      expect(bNeg.postHitCooldown).toBeLessThanOrEqual(0.2);
      expect(Number.isFinite(bNegInf.postHitCooldown)).toBe(true);
    });

    it('regression: a NaN cooldown (left by one NaN dt) must not permanently disable post-hit / out-of-play detection', () => {
      const ball = makeBall({
        pos: { x: PITCH.HALF_LENGTH - 0.22, y: 1.2, z: PITCH.GOAL_HALF_WIDTH },
        vel: { x: 20, y: 0, z: 0 },
        postHitCooldown: NaN,
        outOfBoundsCooldown: NaN,
        netRipple: NaN,
      });
      const res = stepBallPhysics(ball, 1 / 60, 'clear', true);
      console.log('METRIC cooldown_NaN_poison:', JSON.stringify({
        postHit: res.postHit,
        postHitCooldown: ball.postHitCooldown,
        outOfBoundsCooldown: ball.outOfBoundsCooldown,
        netRipple: ball.netRipple,
      }));
      expect(isBallFinite(ball)).toBe(true);
      expect(res.postHit).toBe(true);

      // Consequence: with outOfBoundsCooldown = NaN the ball can roll off the pitch forever
      const roller = makeBall({ pos: { x: 0, y: PITCH.BALL_RADIUS, z: 30 }, vel: { x: 0, y: 0, z: 15 }, outOfBoundsCooldown: NaN });
      let out = 'none';
      for (let i = 0; i < 120 && out === 'none'; i++) out = stepBallPhysics(roller, 1 / 60, 'clear', true).outType;
      expect(out).toBe('touchline'); // actual: never detected, ball ends up against the boards
    });
  });

  describe('9. Long-run stability & shootout use of post hits', () => {
    it('a ball at rest stays exactly at rest for 10,000 ticks in every weather (no drift / jitter)', () => {
      for (const w of ['clear', 'rain', 'snow'] as Weather[]) {
        const b = makeBall({ pos: { x: 10, y: PITCH.BALL_RADIUS, z: -5 } });
        for (let i = 0; i < 10_000; i++) {
          const r = stepBallPhysics(b, 1 / 60, w, true);
          expect(r.outType).toBe('none');
        }
        expect(b.pos).toEqual({ x: 10, y: PITCH.BALL_RADIUS, z: -5 });
        expect(b.vel).toEqual({ x: 0, y: 0, z: 0 });
      }
    });

    it('a dropped, spinning, moving ball always comes fully to rest (no perpetual bouncing or creeping)', () => {
      for (const w of ['clear', 'rain', 'snow'] as Weather[]) {
        for (const dt of [1 / 144, 1 / 60, 0.05]) {
          const b = makeBall({ pos: { x: -20, y: 15, z: 0 }, vel: { x: 6, y: 4, z: 3 }, spin: { x: 2, y: -5, z: 1 } });
          const steps = Math.round(20 / dt);
          for (let i = 0; i < steps; i++) stepBallPhysics(b, dt, w, false);
          expect(b.pos.y).toBe(PITCH.BALL_RADIUS);
          expect(b.vel).toEqual({ x: 0, y: 0, z: 0 });
          expect(isBallFinite(b)).toBe(true);
        }
      }
    });

    it('is deterministic: identical inputs give bit-identical results', () => {
      const run = () => {
        const b = makeBall({ pos: { x: 30, y: 0.5, z: 2 }, vel: { x: 31, y: 5, z: 1.5 }, spin: { x: -1, y: 5, z: 0 } });
        const log: number[] = [];
        for (let i = 0; i < 400; i++) {
          const r = stepBallPhysics(b, 1 / 60, 'rain', true);
          log.push(b.pos.x, b.pos.y, b.pos.z, r.postHit ? 1 : 0, r.goalSide ? 1 : 0);
        }
        return log;
      };
      expect(run()).toEqual(run());
    });

    it('a ball held by a player (ownerId set) is not moved by ball physics', () => {
      const b = makeBall({ pos: { x: 5, y: PITCH.BALL_RADIUS, z: 5 }, vel: { x: 7, y: 0, z: 0 }, ownerId: 'p1' });
      for (let i = 0; i < 60; i++) stepBallPhysics(b, 1 / 60, 'clear', true);
      expect(b.pos).toEqual({ x: 5, y: PITCH.BALL_RADIUS, z: 5 });
    });

    it('BUG: shootout penalty that goes in off the inside of the post counts as a goal (engine.ts:1735/1744)', () => {
      const s = newMatch('spectate', 4242);
      startPenaltyShootout(s);
      const pen = s.penaltyShootout!;
      pen.aimX = 0.84; // just inside the right-hand post
      pen.aimY = 0.3;
      pen.power = 0.6;
      pen.keeperDive = -1; // keeper goes the other way
      pen.lastResult = null;
      launchPenaltyKick(s, pen);
      expect(pen.lastResult).toBeNull();
      let postHit = false;
      for (let i = 0; i < 200 && pen.phase === 'shooting'; i++) {
        stepMatch(s, 1 / 60, createEmptyInput());
        if (pen.lastResult === 'post') postHit = true;
      }
      expect(postHit).toBe(true);
      // The ball ended up wholly over the line, between the posts and under the bar
      expect(s.ball.pos.x).toBeGreaterThan(PITCH.HALF_LENGTH + PITCH.BALL_RADIUS);
      expect(Math.abs(s.ball.pos.z)).toBeLessThan(PITCH.GOAL_HALF_WIDTH - PITCH.BALL_RADIUS);
      expect(s.ball.pos.y).toBeLessThan(PITCH.GOAL_HEIGHT);
      expect(pen.kicks[pen.kicks.length - 1].scored).toBe(true); // actual: false ('post' = miss)
    });
  });
});
