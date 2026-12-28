import { Difficulty, Weather } from './types';

export const PITCH = {
  LENGTH: 105, // X: -52.5 to +52.5
  WIDTH: 68, // Z: -34 to +34
  HALF_LENGTH: 52.5,
  HALF_WIDTH: 34,
  GOAL_WIDTH: 7.32, // Z: -3.66 to +3.66
  GOAL_HALF_WIDTH: 3.66,
  GOAL_HEIGHT: 2.44,
  GOAL_DEPTH: 2.2,
  POST_RADIUS: 0.08,
  BALL_RADIUS: 0.115,
  PENALTY_BOX_DEPTH: 16.5,
  PENALTY_BOX_HALF_WIDTH: 20.16,
  SIX_YARD_DEPTH: 5.5,
  SIX_YARD_HALF_WIDTH: 9.16,
  PENALTY_SPOT_DIST: 11.0, // from goal line => ±41.5
  CENTER_CIRCLE_RADIUS: 9.15,
  CORNER_ARC_RADIUS: 1.0,
  FREE_KICK_WALL_DIST: 9.15,
} as const;

export const PHYSICS = {
  GRAVITY: 9.81,
  AIR_DRAG: 0.021,
  MAGNUS_COEFF: 0.045,
  GROUND_FRICTION: 1.55,
  BOUNCE_RESTITUTION: 0.62,
  ROLL_SPIN_DECAY: 2.1,
  AIR_SPIN_DECAY: 0.48,
  MAX_BALL_SPEED: 42.0,
  PLAYER_RADIUS: 0.42,
  DRIBBLE_REACH: 1.38,
  GK_CATCH_REACH: 1.65,
  GK_DIVE_REACH: 2.85,
  TACKLE_REACH: 1.78,
  SLIDE_REACH: 2.45,
} as const;

export const WEATHER_MODIFIERS: Record<Weather, { friction: number; bounce: number; ballDrag: number; playerSpeedMult: number }> = {
  clear: { friction: 1.0, bounce: 1.0, ballDrag: 1.0, playerSpeedMult: 1.0 },
  rain: { friction: 0.72, bounce: 0.88, ballDrag: 1.08, playerSpeedMult: 0.94 },
  snow: { friction: 1.32, bounce: 0.75, ballDrag: 1.15, playerSpeedMult: 0.89 },
};

export interface DifficultyConfig {
  aiReaction: number; // decision interval seconds (lower = faster)
  aiAccuracy: number; // 0..1
  aiSpeedMult: number;
  aiPressAggression: number; // 0..1
  gkReflexMult: number;
  passErrorDeg: number;
  shotErrorDeg: number;
  tackleCleanChance: number;
}

export const DIFFICULTY_CONFIG: Record<Difficulty, DifficultyConfig> = {
  amateur: {
    aiReaction: 0.58,
    aiAccuracy: 0.56,
    aiSpeedMult: 0.80,
    aiPressAggression: 0.35,
    gkReflexMult: 0.68,
    passErrorDeg: 13.5,
    shotErrorDeg: 14.0,
    tackleCleanChance: 0.68,
  },
  'semi-pro': {
    aiReaction: 0.44,
    aiAccuracy: 0.68,
    aiSpeedMult: 0.88,
    aiPressAggression: 0.48,
    gkReflexMult: 0.80,
    passErrorDeg: 9.5,
    shotErrorDeg: 10.2,
    tackleCleanChance: 0.73,
  },
  professional: {
    aiReaction: 0.32,
    aiAccuracy: 0.79,
    aiSpeedMult: 0.95,
    aiPressAggression: 0.62,
    gkReflexMult: 0.92,
    passErrorDeg: 6.2,
    shotErrorDeg: 6.8,
    tackleCleanChance: 0.77,
  },
  'world-class': {
    aiReaction: 0.22,
    aiAccuracy: 0.88,
    aiSpeedMult: 1.02,
    aiPressAggression: 0.76,
    gkReflexMult: 1.03,
    passErrorDeg: 3.8,
    shotErrorDeg: 4.3,
    tackleCleanChance: 0.82,
  },
  legendary: {
    aiReaction: 0.14,
    aiAccuracy: 0.95,
    aiSpeedMult: 1.07,
    aiPressAggression: 0.88,
    gkReflexMult: 1.12,
    passErrorDeg: 2.0,
    shotErrorDeg: 2.5,
    tackleCleanChance: 0.86,
  },
};

export const MAX_SUBS = 5;
