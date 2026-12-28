import { BallState, Vec3, Weather } from './types';
import { PHYSICS, PITCH, WEATHER_MODIFIERS } from './constants';

export interface BallStepResult {
  postHit: boolean;
  goalSide: 'left' | 'right' | null; // left = x < -52.5, right = x > +52.5
  outType: 'none' | 'touchline' | 'goal-line-left' | 'goal-line-right';
  bouncedHard: boolean;
  hitSpeed: number;
}

export function sanitizeFinite(n: number, fallback = 0): number {
  return Number.isFinite(n) ? n : fallback;
}

export function clampVecSpeed(v: Vec3, maxSpeed: number): void {
  const sq = v.x * v.x + v.y * v.y + v.z * v.z;
  if (sq > maxSpeed * maxSpeed) {
    const s = maxSpeed / Math.sqrt(sq);
    v.x *= s;
    v.y *= s;
    v.z *= s;
  }
}

export function stepBallPhysics(ball: BallState, dt: number, weather: Weather, allowGoalAndOut = true): BallStepResult {
  const result: BallStepResult = {
    postHit: false,
    goalSide: null,
    outType: 'none',
    bouncedHard: false,
    hitSpeed: 0,
  };

  // Invalid dt (NaN, negative, -Infinity) advances nothing; never wind timers backwards or poison them.
  const cdDt = Number.isFinite(dt) ? Math.max(dt, 0) : 0;
  ball.postHitCooldown = sanitizeFinite(ball.postHitCooldown);
  ball.outOfBoundsCooldown = sanitizeFinite(ball.outOfBoundsCooldown);
  ball.netRipple = sanitizeFinite(ball.netRipple);
  if (ball.postHitCooldown > 0) ball.postHitCooldown = Math.max(0, ball.postHitCooldown - cdDt);
  if (ball.outOfBoundsCooldown > 0) ball.outOfBoundsCooldown = Math.max(0, ball.outOfBoundsCooldown - cdDt);
  if (ball.netRipple > 0) ball.netRipple = Math.max(0, ball.netRipple - cdDt * 1.4);

  const safeDt = Math.min(cdDt, 0.05);
  if (safeDt <= 0) return result;

  // Guard against corrupted state
  ball.pos.x = sanitizeFinite(ball.pos.x);
  ball.pos.y = Math.max(PITCH.BALL_RADIUS, sanitizeFinite(ball.pos.y, PITCH.BALL_RADIUS));
  ball.pos.z = sanitizeFinite(ball.pos.z);
  ball.vel.x = sanitizeFinite(ball.vel.x);
  ball.vel.y = sanitizeFinite(ball.vel.y);
  ball.vel.z = sanitizeFinite(ball.vel.z);
  ball.spin.x = sanitizeFinite(ball.spin.x);
  ball.spin.y = sanitizeFinite(ball.spin.y);
  ball.spin.z = sanitizeFinite(ball.spin.z);

  clampVecSpeed(ball.vel, PHYSICS.MAX_BALL_SPEED);

  const wm = WEATHER_MODIFIERS[weather];
  const onGround = ball.pos.y <= PITCH.BALL_RADIUS + 0.025 && Math.abs(ball.vel.y) < 0.85;

  // Forces when free (not dribbling tightly)
  if (!ball.ownerId) {
    // Sub-step so the ball travels <= 3 cm per sub-step: it can never skip past a post/crossbar
    // (contact radius 0.195 m) and the flight is (nearly) frame-rate independent. Max 64 sub-steps.
    const speed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
    const subSteps = Math.min(64, Math.max(1, Math.ceil((speed * safeDt) / 0.03)));
    const subDt = safeDt / subSteps;

    for (let s = 0; s < subSteps; s++) {
      // Gravity
      ball.vel.y -= PHYSICS.GRAVITY * subDt;

      // Air drag
      const curSpeed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
      if (curSpeed > 0.05) {
        const drag = PHYSICS.AIR_DRAG * wm.ballDrag * curSpeed;
        const factor = Math.max(0, 1 - drag * subDt);
        ball.vel.x *= factor;
        ball.vel.y *= factor;
        ball.vel.z *= factor;
      }

      // Magnus effect: spin × velocity (wy creates lateral curve, wx creates dip/lift)
      if (!onGround && curSpeed > 2.0) {
        const m = PHYSICS.MAGNUS_COEFF;
        // spin.y around vertical axis bends velocity in XZ plane
        const ax = m * (ball.spin.y * ball.vel.z - ball.spin.z * ball.vel.y);
        const ay = m * (ball.spin.z * ball.vel.x - ball.spin.x * ball.vel.z);
        const az = m * (ball.spin.x * ball.vel.y - ball.spin.y * ball.vel.x);
        ball.vel.x += ax * subDt;
        ball.vel.y += ay * subDt;
        ball.vel.z += az * subDt;
      }

      // Integrate position
      const prevX = ball.pos.x;
      ball.pos.x += ball.vel.x * subDt;
      ball.pos.y += ball.vel.y * subDt;
      ball.pos.z += ball.vel.z * subDt;

      // Ground bounce & rolling friction
      if (ball.pos.y <= PITCH.BALL_RADIUS) {
        ball.pos.y = PITCH.BALL_RADIUS;
        if (ball.vel.y < -1.2) {
          const hit = Math.abs(ball.vel.y);
          ball.vel.y = -ball.vel.y * PHYSICS.BOUNCE_RESTITUTION * wm.bounce;
          // Topspin skids forward slightly on wet turf
          ball.vel.x *= 0.91;
          ball.vel.z *= 0.91;
          if (hit > 4.5) {
            result.bouncedHard = true;
            result.hitSpeed = Math.max(result.hitSpeed, hit);
          }
        } else {
          ball.vel.y = 0;
        }
        // Rolling friction
        const hSpeed = Math.hypot(ball.vel.x, ball.vel.z);
        if (hSpeed > 0.01) {
          const decel = PHYSICS.GROUND_FRICTION * wm.friction * (1 + hSpeed * 0.06);
          const newSpeed = Math.max(0, hSpeed - decel * subDt);
          const scale = newSpeed / hSpeed;
          ball.vel.x *= scale;
          ball.vel.z *= scale;
          if (newSpeed < 0.05) {
            ball.vel.x = 0;
            ball.vel.z = 0;
          }
        }
        // Spin decay on turf
        const sd = Math.max(0, 1 - PHYSICS.ROLL_SPIN_DECAY * subDt);
        ball.spin.x *= sd;
        ball.spin.y *= sd;
        ball.spin.z *= sd;
      } else {
        const sd = Math.max(0, 1 - PHYSICS.AIR_SPIN_DECAY * subDt);
        ball.spin.x *= sd;
        ball.spin.y *= sd;
        ball.spin.z *= sd;
      }

      // Check goalpost & crossbar collisions on both ends
      const postRes = checkGoalFrameCollision(ball);
      if (postRes.hit && ball.postHitCooldown <= 0) {
        result.postHit = true;
        result.hitSpeed = Math.max(result.hitSpeed, postRes.speed);
        ball.postHitCooldown = 0.2;
      }

      // Net containment if ball is already inside goal or enters goal
      if (ball.inGoal) {
        // Use the net the ball is actually in: ends swap at half-time (and in extra time),
        // so inGoal ('home'/'away') does not map to a fixed side of the pitch.
        const goalSign: -1 | 1 = ball.pos.x < 0 ? -1 : 1;
        constrainBallInNet(ball, goalSign, subDt);
        continue;
      }

      if (allowGoalAndOut) {
        // Goal detection: ball fully crosses goal line (±52.5) between posts and beneath crossbar
        const halfW = PITCH.GOAL_HALF_WIDTH - PITCH.POST_RADIUS;
        const maxH = PITCH.GOAL_HEIGHT - PITCH.POST_RADIUS;

        if (
          prevX >= -PITCH.HALF_LENGTH - PITCH.BALL_RADIUS &&
          ball.pos.x < -PITCH.HALF_LENGTH - PITCH.BALL_RADIUS &&
          Math.abs(ball.pos.z) < halfW &&
          ball.pos.y < maxH
        ) {
          result.goalSide = 'left';
          ball.netRipple = 1.0;
          ball.netRipplePoint = { x: -PITCH.HALF_LENGTH - PITCH.GOAL_DEPTH, y: ball.pos.y, z: ball.pos.z };
          constrainBallInNet(ball, -1, subDt);
          break;
        }
        if (
          prevX <= PITCH.HALF_LENGTH + PITCH.BALL_RADIUS &&
          ball.pos.x > PITCH.HALF_LENGTH + PITCH.BALL_RADIUS &&
          Math.abs(ball.pos.z) < halfW &&
          ball.pos.y < maxH
        ) {
          result.goalSide = 'right';
          ball.netRipple = 1.0;
          ball.netRipplePoint = { x: PITCH.HALF_LENGTH + PITCH.GOAL_DEPTH, y: ball.pos.y, z: ball.pos.z };
          constrainBallInNet(ball, 1, subDt);
          break;
        }

        // Touchlines & Goal lines (non-goal)
        if (ball.outOfBoundsCooldown <= 0) {
          if (Math.abs(ball.pos.z) > PITCH.HALF_WIDTH + PITCH.BALL_RADIUS) {
            result.outType = 'touchline';
            break;
          }
          if (ball.pos.x < -PITCH.HALF_LENGTH - PITCH.BALL_RADIUS * 1.1) {
            result.outType = 'goal-line-left';
            break;
          }
          if (ball.pos.x > PITCH.HALF_LENGTH + PITCH.BALL_RADIUS * 1.1) {
            result.outType = 'goal-line-right';
            break;
          }
        }
      }

      // Soft stadium board clamp so ball never flies infinitely away
      const hardX = PITCH.HALF_LENGTH + 7;
      const hardZ = PITCH.HALF_WIDTH + 6;
      if (Math.abs(ball.pos.x) > hardX) {
        ball.pos.x = Math.sign(ball.pos.x) * hardX;
        ball.vel.x *= -0.35;
      }
      if (Math.abs(ball.pos.z) > hardZ) {
        ball.pos.z = Math.sign(ball.pos.z) * hardZ;
        ball.vel.z *= -0.35;
      }
    }
  }

  return result;
}

const NO_FRAME_HIT = { hit: false, speed: 0 } as const;

function checkGoalFrameCollision(ball: BallState): { hit: boolean; speed: number } {
  let hit = false;
  let maxImpact = 0;
  const rSum = PITCH.BALL_RADIUS + PITCH.POST_RADIUS;
  // Cheap early-out: the frame can only be touched near either goal line (runs every sub-step).
  if (Math.abs(Math.abs(ball.pos.x) - PITCH.HALF_LENGTH) >= rSum) return NO_FRAME_HIT;

  for (let sign = -1; sign <= 1; sign += 2) {
    const gx = sign * PITCH.HALF_LENGTH;
    // Vertical posts at z = ±GOAL_HALF_WIDTH, y in [0, GOAL_HEIGHT]
    if (ball.pos.y <= PITCH.GOAL_HEIGHT + PITCH.BALL_RADIUS) {
      for (const pz of [-PITCH.GOAL_HALF_WIDTH, PITCH.GOAL_HALF_WIDTH]) {
        const dx = ball.pos.x - gx;
        const dz = ball.pos.z - pz;
        const dist = Math.hypot(dx, dz);
        if (dist < rSum && dist > 1e-5) {
          const nx = dx / dist;
          const nz = dz / dist;
          ball.pos.x = gx + nx * (rSum + 0.005);
          ball.pos.z = pz + nz * (rSum + 0.005);
          const vn = ball.vel.x * nx + ball.vel.z * nz;
          if (vn < 0) {
            const impact = Math.abs(vn);
            ball.vel.x -= 1.72 * vn * nx;
            ball.vel.z -= 1.72 * vn * nz;
            hit = true;
            maxImpact = Math.max(maxImpact, impact);
          }
        }
      }
    }

    // Horizontal crossbar at y = GOAL_HEIGHT, x = gx, z in [-GOAL_HALF_WIDTH, +GOAL_HALF_WIDTH]
    if (Math.abs(ball.pos.z) <= PITCH.GOAL_HALF_WIDTH + PITCH.POST_RADIUS) {
      const dx = ball.pos.x - gx;
      const dy = ball.pos.y - PITCH.GOAL_HEIGHT;
      const dist = Math.hypot(dx, dy);
      if (dist < rSum && dist > 1e-5) {
        const nx = dx / dist;
        const ny = dy / dist;
        ball.pos.x = gx + nx * (rSum + 0.005);
        ball.pos.y = PITCH.GOAL_HEIGHT + ny * (rSum + 0.005);
        const vn = ball.vel.x * nx + ball.vel.y * ny;
        if (vn < 0) {
          const impact = Math.abs(vn);
          ball.vel.x -= 1.72 * vn * nx;
          ball.vel.y -= 1.72 * vn * ny;
          hit = true;
          maxImpact = Math.max(maxImpact, impact);
        }
      }
    }
  }

  return { hit, speed: maxImpact };
}

function constrainBallInNet(ball: BallState, goalSign: -1 | 1, dt: number): void {
  const minInner = PITCH.HALF_LENGTH + PITCH.BALL_RADIUS * 0.2;
  const maxOuter = PITCH.HALF_LENGTH + PITCH.GOAL_DEPTH - PITCH.BALL_RADIUS;
  const absX = Math.abs(ball.pos.x);

  if (absX > maxOuter) {
    ball.pos.x = goalSign * maxOuter;
    ball.vel.x *= -0.18;
    ball.vel.y *= 0.45;
    ball.vel.z *= 0.45;
    ball.netRipple = Math.max(ball.netRipple, 0.65);
  }
  if (absX < minInner && Math.sign(ball.pos.x) === goalSign) {
    // Allow staying in net rather than bouncing back onto field
    ball.pos.x = goalSign * minInner;
    ball.vel.x = goalSign * Math.abs(ball.vel.x) * 0.1;
  }
  if (Math.abs(ball.pos.z) > PITCH.GOAL_HALF_WIDTH - PITCH.BALL_RADIUS) {
    ball.pos.z = Math.sign(ball.pos.z) * (PITCH.GOAL_HALF_WIDTH - PITCH.BALL_RADIUS);
    ball.vel.z *= -0.22;
    ball.vel.x *= 0.55;
  }
  if (ball.pos.y > PITCH.GOAL_HEIGHT - PITCH.BALL_RADIUS) {
    ball.pos.y = PITCH.GOAL_HEIGHT - PITCH.BALL_RADIUS;
    ball.vel.y *= -0.2;
  }
  // Extra damping in net (0.9 per 1/60 s, independent of the number of sub-steps)
  const damp = Math.pow(0.9, dt * 60);
  ball.vel.x *= damp;
  ball.vel.z *= damp;
}
