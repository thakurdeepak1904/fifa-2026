import { describe, expect, it } from 'vitest';
import {
  buildMatchSummary,
  checkShootoutWinner,
  createEmptyInput,
  createMatchState,
  getAttackDir,
  kickBall,
  setupKickoff,
  skipReplay,
  startSecondHalf,
  stepMatch,
  substitutePlayer,
} from '../src/game/engine';
import { PITCH } from '../src/game/constants';
import { FormationId, MatchSettings, MatchState, PlayerState, TeamData } from '../src/game/types';
import { FORMATION_LIST } from '../src/data/formations';
import { cloneTeam, getTeamById } from '../src/data/teams';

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

function makeMatch(
  homeId = 'arg',
  awayId = 'fra',
  settingsOverrides: Partial<MatchSettings> = {},
  seed = 202603,
): MatchState {
  const home = cloneTeam(getTeamById(homeId));
  const away = cloneTeam(getTeamById(awayId));
  return createMatchState(home, away, makeSettings(settingsOverrides), seed);
}

function makeTeamWithFormation(baseId: string, formation: FormationId, width = 50): TeamData {
  const team = cloneTeam(getTeamById(baseId));
  team.defaultFormation = formation;
  team.defaultTactics = {
    ...team.defaultTactics,
    formation,
    width,
  };
  return team;
}

function activePlayers(state: MatchState, team?: 'home' | 'away'): PlayerState[] {
  return state.players.filter((p) => !p.redCarded && !p.subbedOut && (!team || p.team === team));
}

function enterLivePlay(state: MatchState): void {
  state.phase = 'live';
  state.setPiece = null;
}

function scoreRealGoal(state: MatchState, scoringTeam: 'home' | 'away'): void {
  enterLivePlay(state);
  const atkDir = getAttackDir(state, scoringTeam);
  const concedingTeam = scoringTeam === 'home' ? 'away' : 'home';

  // Move conceding GK off the goal line so the real physics shot crosses cleanly
  const gk = activePlayers(state, concedingTeam).find((p) => p.assignedPosition === 'GK');
  if (gk) {
    gk.pos = { x: atkDir * (PITCH.HALF_LENGTH - 12), y: 0, z: 18 };
    gk.vel = { x: 0, y: 0, z: 0 };
  }
  // Keep other players clear of the shot lane
  for (const p of activePlayers(state)) {
    if (p.id !== gk?.id) {
      p.pos = { x: -atkDir * 20, y: 0, z: (p.slotIndex % 5 - 2) * 5 };
      p.vel = { x: 0, y: 0, z: 0 };
    }
  }

  const shooter = activePlayers(state, scoringTeam).find((p) => p.assignedPosition !== 'GK')!;
  shooter.pos = { x: atkDir * (PITCH.HALF_LENGTH - 4.5), y: 0, z: 0 };
  state.ball.ownerId = null;
  state.ball.inGoal = null;
  state.ball.pos = { x: atkDir * (PITCH.HALF_LENGTH - 3.5), y: PITCH.BALL_RADIUS, z: 0 };
  state.ball.vel = { x: 0, y: 0, z: 0 };
  state.ball.outOfBoundsCooldown = 0;

  kickBall(state, shooter, atkDir * (PITCH.HALF_LENGTH + 3), 0, 32, 0.2, 0, 0, 'shot');

  let guard = 0;
  while (state.phase === 'live' && guard < 120) {
    stepMatch(state, DT);
    guard++;
  }
  expect(state.phase, `Expected goal to be scored by ${scoringTeam} via live physics`).toBe('goal');
}

function scoreRealOwnGoal(state: MatchState, concedingTeam: 'home' | 'away'): void {
  enterLivePlay(state);
  const defGoalDir = -getAttackDir(state, concedingTeam);

  for (const p of activePlayers(state)) {
    p.pos = { x: -defGoalDir * 20, y: 0, z: (p.slotIndex % 5 - 2) * 5 };
    p.vel = { x: 0, y: 0, z: 0 };
  }

  const ownGoalScorer = activePlayers(state, concedingTeam).find((p) => p.assignedPosition !== 'GK')!;
  ownGoalScorer.pos = { x: defGoalDir * (PITCH.HALF_LENGTH - 4.5), y: 0, z: 0 };
  state.ball.ownerId = null;
  state.ball.inGoal = null;
  state.ball.pos = { x: defGoalDir * (PITCH.HALF_LENGTH - 3.5), y: PITCH.BALL_RADIUS, z: 0 };
  state.ball.vel = { x: 0, y: 0, z: 0 };
  state.ball.outOfBoundsCooldown = 0;

  kickBall(state, ownGoalScorer, defGoalDir * (PITCH.HALF_LENGTH + 3), 0, 32, 0.2, 0, 0, 'clear');

  let guard = 0;
  while (state.phase === 'live' && guard < 120) {
    stepMatch(state, DT);
    guard++;
  }
  expect(state.phase).toBe('goal');
}

function commitRealFoul(state: MatchState, foulerTeam: 'home' | 'away' = 'away'): boolean {
  const prevFouls = state.stats[foulerTeam].fouls;
  const victimTeam = foulerTeam === 'home' ? 'away' : 'home';
  const prevControl = state.settings.controlSide;
  const prevDiff = state.settings.difficulty;

  // Amateur gives lowest tackleCleanChance (0.68 - 0.14 slide = 0.54 => ~46% foul rate)
  state.settings.difficulty = 'amateur';
  state.settings.controlSide = foulerTeam;

  const fouler = activePlayers(state, foulerTeam).find((p) => p.assignedPosition !== 'GK')!;
  const victim = activePlayers(state, victimTeam).find((p) => p.assignedPosition !== 'GK')!;

  let attempts = 0;
  while (state.stats[foulerTeam].fouls === prevFouls && attempts < 80) {
    attempts++;
    enterLivePlay(state);
    // Keep everyone else away so tackle hits victim cleanly
    for (const p of activePlayers(state)) {
      if (p.id !== fouler.id && p.id !== victim.id) {
        p.pos = { x: -35 + (p.slotIndex % 4) * 2, y: 0, z: 25 };
        p.vel = { x: 0, y: 0, z: 0 };
      }
    }
    victim.pos = { x: 0, y: 0, z: 0 };
    victim.vel = { x: 0, y: 0, z: 0 };
    victim.stunTimer = 0;
    victim.hasBall = true;
    state.ball.ownerId = victim.id;
    state.ball.pos = { x: 0.6, y: PITCH.BALL_RADIUS, z: 0 };

    fouler.pos = { x: 1.5, y: 0, z: 0 };
    fouler.vel = { x: 0, y: 0, z: 0 };
    fouler.facing = Math.PI;
    fouler.tackleCooldown = 0;
    fouler.stunTimer = 0;
    fouler.stamina = 100;
    fouler.hasBall = false;
    state.players.forEach((p) => (p.isControlled = false));
    fouler.isControlled = true;
    state.controlledPlayerId = fouler.id;

    const input = createEmptyInput();
    input.throughJustPressed = true;
    stepMatch(state, DT, input);
  }

  state.settings.controlSide = prevControl;
  state.settings.difficulty = prevDiff;
  return state.stats[foulerTeam].fouls > prevFouls;
}

function advanceClockWithoutGoals(state: MatchState, maxSteps: number, stopCondition: (s: MatchState) => boolean): number {
  let steps = 0;
  // Park all players near midfield sidelines, ball pinned to home carrier away from goals
  const carrier = activePlayers(state, 'home').find((p) => p.assignedPosition !== 'GK')!;
  const prevControl = state.settings.controlSide;
  state.settings.controlSide = 'home';

  while (!stopCondition(state) && steps < maxSteps) {
    if (state.phase === 'kickoff' || state.phase === 'set-piece') {
      enterLivePlay(state);
    }
    if (state.phase === 'live') {
      for (const p of activePlayers(state)) {
        if (p.id === carrier.id) {
          p.pos = { x: 0, y: 0, z: 0 };
          p.vel = { x: 0, y: 0, z: 0 };
          p.hasBall = true;
          p.stunTimer = 0;
        } else {
          const offset = p.team === 'home' ? -25 : 25;
          p.pos = { x: offset, y: 0, z: (p.slotIndex - 5) * 4.5 };
          p.vel = { x: 0, y: 0, z: 0 };
        }
      }
      state.ball.ownerId = carrier.id;
      state.ball.pos = { x: 0.6, y: PITCH.BALL_RADIUS, z: 0 };
      state.ball.vel = { x: 0, y: 0, z: 0 };
      state.controlledPlayerId = carrier.id;
      carrier.isControlled = true;
    }
    stepMatch(state, DT, createEmptyInput());
    steps++;
  }

  state.settings.controlSide = prevControl;
  return steps;
}

describe('Agent 03 — Kickoff, Clock & Match Flow', () => {
  // ─── 1. KICKOFF PLACEMENT & EXECUTION ──────────────────────────────────────
  describe('1. Kickoff placement and rules', () => {
    it('places ball at center spot (0, BALL_RADIUS, 0) with zero velocity and spin', () => {
      const state = makeMatch('arg', 'fra');
      expect(state.phase).toBe('kickoff');
      expect(state.ball.pos.x).toBe(0);
      expect(state.ball.pos.y).toBeCloseTo(PITCH.BALL_RADIUS, 5);
      expect(state.ball.pos.z).toBe(0);
      expect(state.ball.vel).toEqual({ x: 0, y: 0, z: 0 });
      expect(state.ball.spin).toEqual({ x: 0, y: 0, z: 0 });
      expect(state.ball.ownerId).toBeNull();
    });

    it('BUG: keeps all 22 players in their own halves and defending team strictly outside 9.15m circle (default ARG vs FRA)', () => {
      const state = makeMatch('arg', 'fra'); // ARG: 4-3-3, FRA: 4-2-3-1 (CAM slot 8 at x=0.14, z=0!)
      const violations: string[] = [];

      for (const p of activePlayers(state)) {
        const dir = getAttackDir(state, p.team);
        const inOwnHalf = dir === 1 ? p.pos.x <= 0 : p.pos.x >= 0;
        if (!inOwnHalf) {
          violations.push(`${p.id} (${p.team}, slot ${p.slotIndex}) in wrong half: x=${p.pos.x.toFixed(2)}, dir=${dir}`);
        }
        if (p.team === 'away') {
          const d = Math.hypot(p.pos.x, p.pos.z);
          if (d <= PITCH.CENTER_CIRCLE_RADIUS) {
            violations.push(
              `${p.id} (${p.team}, slot ${p.slotIndex} ${p.assignedPosition}) inside 9.15m center circle: pos=(${p.pos.x.toFixed(2)}, ${p.pos.z.toFixed(2)}), dist=${d.toFixed(2)}m`,
            );
          }
        }
      }
      expect(violations, `Kickoff violations:\n${violations.join('\n')}`).toEqual([]);
    });

    it('BUG: validates kickoff placement across ALL 6 formations, both kicking teams, both attack directions, and width extremes', () => {
      const violations: string[] = [];

      for (const form of FORMATION_LIST) {
        for (const width of [0, 50, 100]) {
          for (const kickingTeam of ['home', 'away'] as const) {
            for (const homeAttackDir of [1, -1] as const) {
              const home = makeTeamWithFormation('arg', form, width);
              const away = makeTeamWithFormation('fra', form, width);
              const state = createMatchState(home, away, makeSettings(), 42);
              state.homeAttackDir = homeAttackDir;
              setupKickoff(state, kickingTeam);

              for (const p of activePlayers(state)) {
                const dir = getAttackDir(state, p.team);
                const ownHalfOk = dir === 1 ? p.pos.x <= 0 : p.pos.x >= 0;
                if (!ownHalfOk) {
                  violations.push(`${form} w=${width} kick=${kickingTeam} hDir=${homeAttackDir}: ${p.id} wrong half x=${p.pos.x.toFixed(2)}`);
                }
                if (p.team !== kickingTeam) {
                  const d = Math.hypot(p.pos.x, p.pos.z);
                  if (d <= PITCH.CENTER_CIRCLE_RADIUS) {
                    violations.push(
                      `${form} w=${width} kick=${kickingTeam} hDir=${homeAttackDir}: defender ${p.team} slot=${p.slotIndex} inside circle dist=${d.toFixed(2)}m at (${p.pos.x.toFixed(2)}, ${p.pos.z.toFixed(2)})`,
                    );
                  }
                }
              }
            }
          }
        }
      }

      expect(violations, `Found ${violations.length} kickoff violations (sample):\n${violations.slice(0, 12).join('\n')}`).toEqual([]);
    });

    it('BUG: positions kickoff taker near the ball (<= 2.0m from center spot)', () => {
      const state = makeMatch('arg', 'fra');
      const taker = state.players.find((p) => p.id === state.setPiece?.takerId)!;
      expect(taker).toBeDefined();
      const d = Math.hypot(taker.pos.x, taker.pos.z);
      expect(d, `Kickoff taker ${taker.id} (slot ${taker.slotIndex}) is ${d.toFixed(2)}m from center spot`).toBeLessThanOrEqual(2.0);
    });

    it('BUG: does not select a newly substituted defender far from center as kickoff taker', () => {
      const state = makeMatch('arg', 'fra');
      const homeCB = activePlayers(state, 'home').find((p) => p.slotIndex === 2)!;
      const benchSub = state.homeBench[0];
      const res = substitutePlayer(state, 'home', homeCB.id, benchSub.id);
      expect(res.ok).toBe(true);
      setupKickoff(state, 'home');
      const taker = state.players.find((p) => p.id === state.setPiece?.takerId)!;
      const d = Math.hypot(taker.pos.x, taker.pos.z);
      expect(d, `After subbing slot 2, taker ${taker.id} (slot ${taker.slotIndex}) is ${d.toFixed(2)}m from center`).toBeLessThanOrEqual(2.5);
    });

    it('BUG: AI kickoff countdown runs in real time (fires after ~1 s at 30, 60 and 144 fps alike)', () => {
      // The game loop (MatchView.tsx) passes the real frame dt; executeSetPiece decrements the
      // set-piece timer by a hard-coded 1/60 per tick, so the countdown depends on frame rate.
      for (const fps of [30, 60, 144]) {
        const state = makeMatch('arg', 'fra', { controlSide: 'spectate' });
        const dt = 1 / fps;
        const initialTimer = state.setPiece!.timer; // 1.0 s
        // 0.5 s of real time: must NOT have fired yet at any frame rate
        for (let t = 0; t < Math.round(0.5 * fps); t++) stepMatch(state, dt, createEmptyInput());
        expect(state.phase, `${fps} fps: kickoff fired before 0.5 s of real time`).toBe('kickoff');
        expect(state.setPiece!.timer, `${fps} fps: timer after 0.5 s`).toBeCloseTo(initialTimer - 0.5, 2);
        // 1.1 s total: must have fired at every frame rate
        for (let t = Math.round(0.5 * fps); t < Math.round(1.1 * fps); t++) stepMatch(state, dt, createEmptyInput());
        expect(state.phase, `${fps} fps: kickoff not executed after 1.1 s of real time`).not.toBe('kickoff');
      }
    });

    it('supports kickoff controlSide for home, away, and spectate', () => {
      const sHome = makeMatch('arg', 'fra', { controlSide: 'home' });
      expect(sHome.controlledPlayerId).toBe(sHome.setPiece?.takerId);
      expect(sHome.setPiece?.timer).toBe(3.5);

      const sAway = makeMatch('arg', 'fra', { controlSide: 'away' });
      expect(sAway.controlledPlayerId?.startsWith('away_')).toBe(true);
      expect(sAway.setPiece?.timer).toBe(1.0);

      const sSpec = makeMatch('arg', 'fra', { controlSide: 'spectate' });
      expect(sSpec.controlledPlayerId).toBeNull();
      expect(sSpec.setPiece?.timer).toBe(1.0);
    });
  });

  // ─── 2. FIRST HALF CLOCK & TIME SCALE ─────────────────────────────────────
  describe('2. First half time scale and transition to halftime', () => {
    it.each([1, 2, 3])('runs at accurate time scale for halfLengthMinutes=%i and transitions to halftime at 45:00', (halfLen) => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: halfLen, controlSide: 'spectate' });
      const expectedScale = (45 * 60) / (halfLen * 60);

      enterLivePlay(state);
      // Verify single-tick scale accuracy
      stepMatch(state, DT);
      expect(state.clockSeconds).toBeCloseTo(DT * expectedScale, 6);
      expect(state.matchMinute).toBe(0);

      // Run through the entire first half without goals/stoppage
      const remainingSteps = advanceClockWithoutGoals(
        state,
        halfLen * 60 * 60 + 200,
        (s) => s.phase === 'halftime',
      );
      const totalLiveTicks = 1 + remainingSteps;
      const expectedRealSeconds = halfLen * 60;
      const actualRealSeconds = totalLiveTicks * DT;

      expect(state.phase).toBe('halftime');
      expect(state.period).toBe(1);
      expect(state.clockSeconds).toBeGreaterThanOrEqual(45 * 60);
      expect(state.clockSeconds).toBeLessThan(45 * 60 + expectedScale * DT + 1e-6);
      expect(state.matchMinute).toBe(45);
      expect(actualRealSeconds).toBeCloseTo(expectedRealSeconds, 1);
      expect(state.bannerText).toBe('HALF TIME');
      expect(state.audioQueue.some((a) => a.type === 'whistle-long')).toBe(true);
    });

    it('includes stoppage time before transitioning from first half to halftime', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1 });
      scoreRealGoal(state, 'home'); // +0.5 min stoppage => ceil(0.5) = 1 => 46:00
      scoreRealGoal(state, 'away'); // +0.5 min stoppage => ceil(1.0) = 1 => 46:00
      scoreRealGoal(state, 'home'); // +0.5 min stoppage => ceil(1.5) = 2 => 47:00
      expect(state.stoppageMinutes).toBeCloseTo(1.5, 5);

      enterLivePlay(state);
      state.clockSeconds = 45 * 60 + 5;
      // Still live during 45'+
      advanceClockWithoutGoals(state, 5, (s) => s.phase === 'halftime');
      expect(state.phase).toBe('live');

      // Continue until halftime
      advanceClockWithoutGoals(state, 10000, (s) => s.phase === 'halftime');
      expect(state.phase).toBe('halftime');
      expect(state.clockSeconds).toBeGreaterThanOrEqual(47 * 60);
      expect(state.clockSeconds).toBeLessThan(47 * 60 + 1);
      expect(state.matchMinute).toBe(47);
    });

    it('runs a real unscripted AI-vs-AI 1-minute first half without NaN or stuck state', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'spectate' }, 999111);
      let ticks = 0;
      // Allow enough ticks considering set pieces/kickoffs/goal celebrations stop the clock
      while (state.phase !== 'halftime' && ticks < 25000) {
        stepMatch(state, DT);
        ticks++;
      }
      expect(state.phase).toBe('halftime');
      expect(Number.isFinite(state.clockSeconds)).toBe(true);
      expect(Number.isFinite(state.ball.pos.x)).toBe(true);
      expect(Number.isFinite(state.ball.pos.y)).toBe(true);
      expect(Number.isFinite(state.ball.pos.z)).toBe(true);
      for (const p of state.players) {
        expect(Number.isFinite(p.pos.x)).toBe(true);
        expect(Number.isFinite(p.pos.z)).toBe(true);
        expect(Number.isFinite(p.stamina)).toBe(true);
      }
      // Clock stays frozen during halftime
      const htClock = state.clockSeconds;
      for (let i = 0; i < 60; i++) stepMatch(state, DT);
      expect(state.clockSeconds).toBe(htClock);
    });

    it('clamps rawDt > 0.05 to 0.05, ignores rawDt <= 0, and clamps halfLengthMinutes < 1/3 to 20s minimum', () => {
      const s = makeMatch('arg', 'fra', { halfLengthMinutes: 1 });
      enterLivePlay(s);
      stepMatch(s, -0.5);
      stepMatch(s, 0);
      expect(s.clockSeconds).toBe(0);
      expect(s.tickCount).toBe(0);

      stepMatch(s, 5.0); // clamped to 0.05s * 45 = 2.25 match seconds
      expect(s.clockSeconds).toBeCloseTo(0.05 * 45, 5);

      const sFast = makeMatch('arg', 'fra', { halfLengthMinutes: 0 });
      enterLivePlay(sFast);
      stepMatch(sFast, 0.05);
      // realHalfSeconds = max(20, 0) = 20 => timeScale = 2700 / 20 = 135
      expect(sFast.clockSeconds).toBeCloseTo(0.05 * 135, 5);

      // (Tester 02: removed a halfLengthMinutes=NaN assertion. NaN cannot reach the engine:
      // KickOffScreen offers a fixed <select> of 1/2/3/4/6 and storage.sanitizeSaveData
      // whitelists defaultHalfLength, so this was a hardening wish, not a reachable bug.)
    });
  });

  // ─── 3. START SECOND HALF & SIDE SWAP ─────────────────────────────────────
  describe('3. startSecondHalf behavior and side swap', () => {
    it('swaps homeAttackDir (+1 -> -1), resets clock to 45:00, clears stoppage, awards kickoff to away, recovers minor stamina', () => {
      const state = makeMatch('arg', 'esp', { halfLengthMinutes: 1 }); // Neither uses CAM slot 8, avoiding unrelated kickoff bug
      state.stoppageMinutes = 2.5;
      // Reduce active players' stamina and red-card/sub one player
      const homeActive = activePlayers(state, 'home');
      const redCarded = homeActive[1];
      redCarded.redCarded = true;
      redCarded.stamina = 40;
      const highStam = homeActive[0];
      highStam.stamina = 96;
      const lowStam = homeActive[2];
      lowStam.stamina = 60;

      // Move to halftime
      enterLivePlay(state);
      state.clockSeconds = (45 + 3) * 60;
      stepMatch(state, DT);
      expect(state.phase).toBe('halftime');
      expect(state.homeAttackDir).toBe(1);

      startSecondHalf(state);

      expect(state.period).toBe(2);
      expect(state.phase).toBe('kickoff');
      expect(state.homeAttackDir).toBe(-1);
      expect(getAttackDir(state, 'home')).toBe(-1);
      expect(getAttackDir(state, 'away')).toBe(1);
      expect(state.clockSeconds).toBe(45 * 60);
      expect(state.matchMinute).toBe(45);
      expect(state.stoppageMinutes).toBe(0);
      expect(state.setPiece?.type).toBe('kickoff');
      expect(state.setPiece?.team).toBe('away');

      // Stamina checks
      expect(lowStam.stamina).toBe(69); // +9
      expect(highStam.stamina).toBe(100); // capped at 100
      expect(redCarded.stamina).toBe(40); // red-carded excluded from recovery

      // Own halves swapped in 2nd half: home x >= 0, away x <= 0
      // (Tester 02: the centre-circle check for the defending team was removed here; it is the
      // same getKickoffAnchor bug already covered by the "BUG: validates kickoff placement ..."
      // test with homeAttackDir=-1, and it masked every startSecondHalf assertion below it.)
      for (const p of activePlayers(state, 'home')) {
        expect(p.pos.x).toBeGreaterThanOrEqual(0);
      }
      for (const p of activePlayers(state, 'away')) {
        expect(p.pos.x).toBeLessThanOrEqual(0);
      }
    });

    it('is a no-op when called outside halftime or extra-time-break', () => {
      const state = makeMatch('arg', 'fra');
      expect(state.phase).toBe('kickoff');
      startSecondHalf(state);
      expect(state.period).toBe(1);
      expect(state.homeAttackDir).toBe(1);

      enterLivePlay(state);
      state.clockSeconds = 600;
      startSecondHalf(state);
      expect(state.period).toBe(1);
      expect(state.clockSeconds).toBe(600);
      expect(state.homeAttackDir).toBe(1);

      state.phase = 'fulltime';
      startSecondHalf(state);
      expect(state.phase).toBe('fulltime');
    });

    it('credits goals correctly after second-half side swap', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1 });
      state.phase = 'halftime';
      startSecondHalf(state);
      expect(state.homeAttackDir).toBe(-1);

      scoreRealGoal(state, 'home'); // ball goes into -X ('left') goal
      expect(state.homeScore).toBe(1);
      expect(state.awayScore).toBe(0);

      scoreRealGoal(state, 'away'); // ball goes into +X ('right') goal
      expect(state.homeScore).toBe(1);
      expect(state.awayScore).toBe(1);
    });

    it('BUG: awards kickoff to conceding team (NOT scoring team) after an own goal', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'spectate' });
      scoreRealOwnGoal(state, 'away'); // Home gets +1, AWAY conceded
      expect(state.homeScore).toBe(1);
      expect(state.awayScore).toBe(0);

      // Step past goal celebration (2.3s)
      let guard = 0;
      while (state.phase === 'goal' && guard < 300) {
        stepMatch(state, DT);
        guard++;
      }
      expect(state.phase).toBe('kickoff');
      expect(
        state.setPiece?.team,
        `After away scored an own goal (home leads 1-0), conceding team 'away' should kick off, got '${state.setPiece?.team}'`,
      ).toBe('away');
    });
  });

  // ─── 4. STOPPAGE TIME ─────────────────────────────────────────────────────
  describe('4. Stoppage time growth and cap (<= 6)', () => {
    it('grows by +0.5 per goal and caps strictly at 6', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1 });
      expect(state.stoppageMinutes).toBe(0);

      for (let i = 1; i <= 15; i++) {
        scoreRealGoal(state, i % 2 === 1 ? 'home' : 'away');
        const expected = Math.min(6, i * 0.5);
        expect(state.stoppageMinutes).toBeCloseTo(expected, 5);
        expect(state.stoppageMinutes).toBeLessThanOrEqual(6);
      }
      expect(state.stoppageMinutes).toBe(6);

      // Verify first half ends at 51:00 (45 + 6)
      enterLivePlay(state);
      state.clockSeconds = 50 * 60 + 50;
      stepMatch(state, DT);
      expect(state.phase).toBe('live');

      advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'halftime');
      expect(state.phase).toBe('halftime');
      expect(state.matchMinute).toBe(51);
    });

    it('grows by +0.3 per foul and caps strictly at 6 (and checks ceil precision at 10 fouls)', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1 }, 1337);
      let foulsCommitted = 0;

      for (let i = 0; i < 24; i++) {
        const ok = commitRealFoul(state, 'away');
        expect(ok, `Failed to commit foul #${i + 1}`).toBe(true);
        foulsCommitted++;
        const expected = Math.min(6, foulsCommitted * 0.3);
        expect(state.stoppageMinutes).toBeCloseTo(expected, 5);
        expect(state.stoppageMinutes).toBeLessThanOrEqual(6);

        if (foulsCommitted === 10) {
          // 10 * 0.3 = 3.0 minutes exact => Math.ceil should be 3 (not 4 from IEEE-754 drift!)
          expect(Math.ceil(state.stoppageMinutes)).toBe(3);
        }
      }
      expect(state.stoppageMinutes).toBe(6);
    });

    it('caps extra-time stoppage at 3 minutes (ceil(stoppage * 0.5))', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, extraTime: true, penalties: true });
      state.phase = 'extra-time-break';
      startSecondHalf(state);
      expect(state.period).toBe(3);
      expect(state.stoppageMinutes).toBe(0);

      for (let i = 0; i < 14; i++) {
        scoreRealGoal(state, 'home');
      }
      expect(state.stoppageMinutes).toBe(6);

      enterLivePlay(state);
      state.clockSeconds = 107 * 60 + 55;
      stepMatch(state, DT);
      expect(state.period).toBe(3); // still in 107' (< 108:00)

      advanceClockWithoutGoals(state, 1000, (s) => s.period === 4);
      expect(state.period).toBe(4);
      expect(state.stoppageMinutes).toBe(0);
    });
  });

  // ─── 5. FULL TIME DRAW (NO ET, NO PEN) ────────────────────────────────────
  describe('5. Full time draw with extraTime=false, penalties=false', () => {
    it('ends at 90:00 in fulltime with winner="draw" (0-0 and 1-1)', () => {
      for (const scoreEach of [0, 1]) {
        const state = makeMatch('arg', 'fra', {
          halfLengthMinutes: 1,
          extraTime: false,
          penalties: false,
        });
        state.phase = 'halftime';
        startSecondHalf(state);
        if (scoreEach > 0) {
          scoreRealGoal(state, 'home');
          scoreRealGoal(state, 'away');
        }
        const expectedEndMin = 90 + Math.ceil(state.stoppageMinutes);
        enterLivePlay(state);
        state.clockSeconds = (expectedEndMin - 1) * 60 + 50;
        advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'fulltime');

        expect(state.phase).toBe('fulltime');
        expect(state.winner).toBe('draw');
        expect(state.penaltyShootout).toBeNull();
        expect(state.motmPlayerId).toBeTruthy();

        const summary = buildMatchSummary(state);
        expect(summary.winner).toBe('draw');
        expect(summary.homeScore).toBe(scoreEach);
        expect(summary.awayScore).toBe(scoreEach);
        expect(summary.homePenScore).toBeUndefined();
        expect(summary.awayPenScore).toBeUndefined();

        // Further steps do not mutate clock or phase
        const ftClock = state.clockSeconds;
        for (let i = 0; i < 60; i++) stepMatch(state, DT);
        expect(state.phase).toBe('fulltime');
        expect(state.clockSeconds).toBe(ftClock);
      }
    });
  });

  // ─── 6. FULL TIME DRAW WITH ET + PENALTIES ────────────────────────────────
  describe('6. Full time draw with extraTime=true, penalties=true', () => {
    it('flows through extra-time-break -> ET1 -> ET2 -> penalty-shootout -> fulltime with winner decided', () => {
      const state = makeMatch(
        'arg',
        'fra',
        { halfLengthMinutes: 1, extraTime: true, penalties: true, controlSide: 'spectate' },
        555666,
      );
      // Enter 2nd half and finish at 0-0
      state.phase = 'halftime';
      startSecondHalf(state);
      expect(state.homeAttackDir).toBe(-1);

      enterLivePlay(state);
      state.clockSeconds = 89 * 60 + 50;
      advanceClockWithoutGoals(state, 1000, (s) => s.phase !== 'live');

      expect(state.phase).toBe('extra-time-break');
      expect(state.winner).toBeNull();

      // Clock frozen during extra-time-break
      const etbClock = state.clockSeconds;
      for (let i = 0; i < 30; i++) stepMatch(state, DT);
      expect(state.clockSeconds).toBe(etbClock);
      expect(state.phase).toBe('extra-time-break');

      // Start ET1
      startSecondHalf(state);
      expect(state.period).toBe(3);
      expect(state.phase).toBe('kickoff');
      expect(state.clockSeconds).toBe(90 * 60);
      expect(state.matchMinute).toBe(90);
      expect(state.homeAttackDir).toBe(1);
      expect(state.setPiece?.team).toBe('home');

      // Run full ET1 (15 game min = 20 real sec at halfLen=1)
      const et1Steps = advanceClockWithoutGoals(state, 5000, (s) => s.period === 4);
      expect(state.period).toBe(4);
      expect(state.phase).toBe('kickoff');
      expect(state.homeAttackDir).toBe(-1);
      expect(state.clockSeconds).toBe(105 * 60);
      expect(state.matchMinute, 'ET2 transition should set matchMinute to 105 immediately').toBe(105);
      expect(state.setPiece?.team).toBe('away');
      expect(et1Steps * DT).toBeCloseTo(20, 0);

      // Run full ET2 (15 game min = 20 real sec)
      const et2Steps = advanceClockWithoutGoals(state, 5000, (s) => s.phase === 'penalty-shootout');
      expect(state.phase).toBe('penalty-shootout');
      expect(state.penaltyShootout).not.toBeNull();
      expect(et2Steps * DT).toBeCloseTo(20, 0);

      // Run penalty shootout to completion
      let penSteps = 0;
      while (state.phase === 'penalty-shootout' && penSteps < 20000) {
        stepMatch(state, DT);
        penSteps++;
      }

      expect(state.phase).toBe('fulltime');
      expect(state.penaltyShootout?.phase).toBe('done');
      expect(state.winner === 'home' || state.winner === 'away').toBe(true);
      expect(state.penaltyShootout?.winner).toBe(state.winner);
      expect(state.penaltyShootout!.homeScore).not.toBe(state.penaltyShootout!.awayScore);
      expect(state.penaltyShootout!.kicks.length).toBeGreaterThanOrEqual(6);

      const summary = buildMatchSummary(state);
      expect(summary.winner).toBe(state.winner);
      expect(summary.homePenScore).toBe(state.penaltyShootout!.homeScore);
      expect(summary.awayPenScore).toBe(state.penaltyShootout!.awayScore);
    });

    it('ends in fulltime after ET2 if a winner is decided during extra time (skips penalties)', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, extraTime: true, penalties: true });
      state.phase = 'extra-time-break';
      startSecondHalf(state); // ET1
      scoreRealGoal(state, 'away'); // 0-1 in ET1
      enterLivePlay(state);
      state.clockSeconds = 105 * 60 + 55;
      advanceClockWithoutGoals(state, 1000, (s) => s.period === 4);
      expect(state.period).toBe(4);

      enterLivePlay(state);
      state.clockSeconds = 119 * 60 + 50;
      advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'fulltime');
      expect(state.phase).toBe('fulltime');
      expect(state.winner).toBe('away');
      expect(state.penaltyShootout).toBeNull();
    });

    it('ends in fulltime draw after ET2 when extraTime=true, penalties=false', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, extraTime: true, penalties: false });
      state.phase = 'extra-time-break';
      startSecondHalf(state);
      enterLivePlay(state);
      state.clockSeconds = 104 * 60 + 55;
      advanceClockWithoutGoals(state, 1000, (s) => s.period === 4);
      enterLivePlay(state);
      state.clockSeconds = 119 * 60 + 55;
      advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'fulltime');
      expect(state.phase).toBe('fulltime');
      expect(state.winner).toBe('draw');
      expect(state.penaltyShootout).toBeNull();
    });

    it('verifies checkShootoutWinner early clinch, 5-kick completion, and sudden death rules', () => {
      const makePen = (homeHits: boolean[], awayHits: boolean[]) => {
        const kicks: any[] = [];
        for (let i = 0; i < Math.max(homeHits.length, awayHits.length); i++) {
          if (i < homeHits.length) kicks.push({ team: 'home', playerId: 'h', playerName: 'H', scored: homeHits[i], round: i + 1 });
          if (i < awayHits.length) kicks.push({ team: 'away', playerId: 'a', playerName: 'A', scored: awayHits[i], round: i + 1 });
        }
        return {
          round: Math.max(homeHits.length, awayHits.length),
          turn: 'home' as const,
          kicks,
          homeScore: homeHits.filter(Boolean).length,
          awayScore: awayHits.filter(Boolean).length,
          aimX: 0, aimY: 0.5, power: 0.7, keeperDive: 0 as const,
          phase: 'result' as const, phaseTimer: 0, lastResult: null, winner: null,
        };
      };

      // 3-0 after 3 each => home mathematically clinches
      expect(checkShootoutWinner(makePen([true, true, true], [false, false, false]))).toBe('home');
      // 0-3 after 3 each => away clinches
      expect(checkShootoutWinner(makePen([false, false, false], [true, true, true]))).toBe('away');
      // 4-1 after home 4, away 3 (away can still tie 4-4? No, 1+2=3 < 4 => home clinches!)
      expect(checkShootoutWinner(makePen([true, true, true, true], [true, false, false]))).toBe('home');
      // 5-4 after home 5, away 4 => away can still tie => null
      expect(checkShootoutWinner(makePen([true, true, true, true, true], [true, true, true, true]))).toBeNull();
      // 5-5 after 5 each => sudden death => null
      expect(checkShootoutWinner(makePen([true, true, true, true, true], [true, true, true, true, true]))).toBeNull();
      // Sudden death 6-5 after home shoots, away hasn't => null
      expect(checkShootoutWinner(makePen([true, true, true, true, true, true], [true, true, true, true, true]))).toBeNull();
      // Sudden death 6-5 after both shoot => home wins
      expect(checkShootoutWinner(makePen([true, true, true, true, true, true], [true, true, true, true, true, false]))).toBe('home');
      // Sudden death 5-6 after both shoot => away wins
      expect(checkShootoutWinner(makePen([true, true, true, true, true, false], [true, true, true, true, true, true]))).toBe('away');
    });

    it('resolves penalty shootouts deterministically across 10 different seeds with no stuck states', () => {
      let homeWins = 0;
      let awayWins = 0;
      for (let seed = 100; seed < 110; seed++) {
        const state = makeMatch('arg', 'fra', { extraTime: false, penalties: true, controlSide: 'spectate' }, seed);
        state.phase = 'halftime';
        startSecondHalf(state);
        enterLivePlay(state);
        state.clockSeconds = 89 * 60 + 55;
        advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'penalty-shootout');

        let steps = 0;
        while (state.phase === 'penalty-shootout' && steps < 30000) {
          stepMatch(state, DT);
          steps++;
        }
        expect(state.phase).toBe('fulltime');
        expect(state.winner === 'home' || state.winner === 'away').toBe(true);
        if (state.winner === 'home') homeWins++;
        else awayWins++;
      }
      expect(homeWins + awayWins).toBe(10);
    });
  });

  // ─── 7. FULL TIME DRAW WITH extraTime=false, penalties=true ───────────────
  describe('7. Full time draw with extraTime=false, penalties=true', () => {
    it('jumps straight to penalty-shootout at 90:00 (skips extra-time-break)', () => {
      const state = makeMatch(
        'arg',
        'fra',
        { halfLengthMinutes: 1, extraTime: false, penalties: true, controlSide: 'spectate' },
        777888,
      );
      state.phase = 'halftime';
      startSecondHalf(state);
      scoreRealGoal(state, 'home');
      scoreRealGoal(state, 'away'); // 1-1 draw, stoppage = 1.0 => targetEnd = 91:00

      enterLivePlay(state);
      state.clockSeconds = 90 * 60 + 50;
      advanceClockWithoutGoals(state, 1000, (s) => s.phase !== 'live');

      expect(state.phase).toBe('penalty-shootout');
      expect(state.period).toBe(2);
      expect(state.penaltyShootout).not.toBeNull();
      expect(state.penaltyShootout?.turn).toBe('home');
      expect(state.penaltyShootout?.round).toBe(1);

      let penSteps = 0;
      while (state.phase === 'penalty-shootout' && penSteps < 20000) {
        stepMatch(state, DT);
        penSteps++;
      }
      expect(state.phase).toBe('fulltime');
      expect(state.winner === 'home' || state.winner === 'away').toBe(true);
    });
  });

  // ─── 8. NON-DRAW AT 90' ENDS IMMEDIATELY ──────────────────────────────────
  describe('8. Non-draw at 90:00 ends immediately in fulltime even if ET & penalties enabled', () => {
    it.each(['home', 'away'] as const)('ends immediately in fulltime with winner=%s when leading 1-0 at 90:00', (leader) => {
      const state = makeMatch('arg', 'fra', {
        halfLengthMinutes: 1,
        extraTime: true,
        penalties: true,
      });
      state.phase = 'halftime';
      startSecondHalf(state);
      scoreRealGoal(state, leader);
      expect(state.stoppageMinutes).toBeCloseTo(0.5, 5); // targetEnd = 91:00

      enterLivePlay(state);
      state.clockSeconds = 90 * 60 + 50;
      advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'fulltime');

      expect(state.phase).toBe('fulltime');
      expect(state.period).toBe(2);
      expect(state.winner).toBe(leader);
      expect(state.penaltyShootout).toBeNull();
      const summary = buildMatchSummary(state);
      expect(summary.winner).toBe(leader);
      expect(summary.homePenScore).toBeUndefined();
      expect(summary.awayPenScore).toBeUndefined();
    });

    it('extends 2nd half when stoppage-time goal is scored, then ends with winner', () => {
      const state = makeMatch('arg', 'fra', {
        halfLengthMinutes: 1,
        extraTime: true,
        penalties: true,
      });
      state.phase = 'halftime';
      startSecondHalf(state);
      // Score 2 goals -> stoppage = 1.0 -> targetEnd = 91:00
      scoreRealGoal(state, 'home');
      scoreRealGoal(state, 'away');
      enterLivePlay(state);
      state.clockSeconds = 90 * 60 + 30;
      // Score dramatic 91st-minute winner -> stoppage becomes 1.5 -> ceil = 2 -> targetEnd = 92:00
      scoreRealGoal(state, 'away');
      expect(state.stoppageMinutes).toBeCloseTo(1.5, 5);
      expect(state.awayScore).toBe(2);

      enterLivePlay(state);
      state.clockSeconds = 91 * 60 + 50;
      advanceClockWithoutGoals(state, 1000, (s) => s.phase === 'fulltime');
      expect(state.phase).toBe('fulltime');
      expect(state.winner).toBe('away');
      expect(state.matchMinute).toBe(92);
      expect(state.penaltyShootout).toBeNull();
    });
  });
  // ─── 9. TESTER 02 ADDITIONS ───────────────────────────────────────────────
  describe('9. Tester 02 — kickoff after goals, clock freezing, halves, replay & skip', () => {
    function finishGoalCelebration(state: MatchState): void {
      let guard = 0;
      while (state.phase === 'goal' && guard < 400) {
        stepMatch(state, DT);
        guard++;
      }
    }

    it.each([1, 2] as const)('after a normal goal in period %i the conceding team kicks off', (period) => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'spectate' });
      if (period === 2) {
        state.phase = 'halftime';
        startSecondHalf(state);
      }
      scoreRealGoal(state, 'home');
      finishGoalCelebration(state);
      expect(state.phase).toBe('kickoff');
      expect(state.setPiece?.team).toBe('away');
      const taker = state.players.find((p) => p.id === state.setPiece?.takerId)!;
      expect(taker.team).toBe('away');

      scoreRealGoal(state, 'away');
      finishGoalCelebration(state);
      expect(state.phase).toBe('kickoff');
      expect(state.setPiece?.team).toBe('home');
      expect(state.ball.pos.x).toBe(0);
      expect(state.ball.pos.z).toBe(0);
    });

    it('BUG: after an own goal, skipping the goal replay gives the kickoff to the conceding team', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'home' });
      scoreRealOwnGoal(state, 'home'); // home defender puts it in own net => away leads 0-1
      expect(state.awayScore).toBe(1);
      // Emulate the replay that runs after a goal when a human is playing, then skip it
      state.phase = 'replay';
      state.replayReturnPhase = 'kickoff';
      skipReplay(state);
      expect(state.phase).toBe('kickoff');
      expect(state.setPiece?.team, 'home conceded, so home must restart with the kickoff').toBe('home');
    });

    it('clock does not run during kickoff countdown, set-piece countdown or goal celebration', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'home' });
      // Human kickoff waits 3.5 s for input: clock must stay at 0
      for (let i = 0; i < 120; i++) stepMatch(state, DT);
      expect(state.phase).toBe('kickoff');
      expect(state.clockSeconds).toBe(0);

      scoreRealGoal(state, 'away');
      const atGoal = state.clockSeconds;
      for (let i = 0; i < 60; i++) stepMatch(state, DT);
      expect(state.phase).toBe('goal');
      expect(state.clockSeconds).toBe(atGoal);
    });

    it('match clock is frame-rate independent during live play (30 / 60 / 144 fps)', () => {
      const clocks: number[] = [];
      for (const fps of [30, 60, 144]) {
        const state = makeMatch('arg', 'fra', { halfLengthMinutes: 2, controlSide: 'spectate' });
        enterLivePlay(state);
        // freeze everybody so no goal/out-of-play interrupts: just check the clock integration
        const dt = 1 / fps;
        for (let i = 0; i < fps * 2; i++) {
          if (state.phase !== 'live') enterLivePlay(state);
          stepMatch(state, dt);
        }
        clocks.push(state.clockSeconds);
      }
      // 2 real seconds at halfLength=2 => 2 * (2700 / 120) = 45 match seconds
      for (const c of clocks) expect(c).toBeCloseTo(45, 3);
    });

    it('human second-half kickoff: away user controls the taker and gets the long 3.5 s window', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'away' });
      state.phase = 'halftime';
      startSecondHalf(state);
      expect(state.setPiece?.team).toBe('away');
      expect(state.controlledPlayerId).toBe(state.setPiece?.takerId);
      expect(state.setPiece?.timer).toBe(3.5);
      // Pressing pass executes the kickoff immediately; kicking team gets first touch
      const input = createEmptyInput();
      input.passJustPressed = true;
      stepMatch(state, DT, input);
      expect(state.phase).toBe('live');
      expect(state.ball.lastTouchTeam).toBe('away');
    });

    it('a halftime substitution starts the second half in the right half at the replaced player\'s kickoff spot', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1 });
      state.phase = 'halftime';
      const out = activePlayers(state, 'home').find((p) => p.slotIndex === 4)!;
      const res = substitutePlayer(state, 'home', out.id, state.homeBench[0].id);
      expect(res.ok).toBe(true);
      startSecondHalf(state);
      const sub = activePlayers(state, 'home').find((p) => p.slotIndex === 4)!;
      expect(sub.id).not.toBe(out.id);
      expect(sub.pos.x).toBeGreaterThanOrEqual(0); // home defends +X in the 2nd half
      expect(activePlayers(state, 'home')).toHaveLength(11);
      expect(state.players.find((p) => p.id === out.id)!.subbedOut).toBe(true);
    });

    it.each([
      { seed: 31337, extraTime: false, penalties: false },
      { seed: 4242, extraTime: true, penalties: true },
    ])('unscripted AI match (seed $seed, ET=$extraTime, pens=$penalties) flows through every period with sane clock', ({ seed, extraTime, penalties }) => {
      const state = makeMatch('bra', 'ger', { halfLengthMinutes: 1, controlSide: 'spectate', extraTime, penalties }, seed);
      const periodsSeen: number[] = [state.period];
      let prevClock = state.clockSeconds;
      let prevPeriod = state.period;
      let ticks = 0;
      while (state.phase !== 'fulltime' && ticks < 120000) {
        if (state.phase === 'halftime' || state.phase === 'extra-time-break') startSecondHalf(state);
        stepMatch(state, DT);
        ticks++;
        if (state.period !== prevPeriod) {
          periodsSeen.push(state.period);
          prevPeriod = state.period;
          prevClock = state.clockSeconds;
          continue;
        }
        expect(Number.isFinite(state.clockSeconds)).toBe(true);
        expect(state.clockSeconds, `clock went backwards in period ${state.period}`).toBeGreaterThanOrEqual(prevClock);
        prevClock = state.clockSeconds;
      }
      expect(state.phase).toBe('fulltime');
      const goals = state.events.filter((e) => e.type === 'goal' || e.type === 'own-goal' || e.type === 'penalty-goal');
      expect(goals.filter((e) => e.team === 'home').length).toBe(state.homeScore);
      expect(goals.filter((e) => e.team === 'away').length).toBe(state.awayScore);
      expect(periodsSeen.slice(0, 2)).toEqual([1, 2]);
      for (let i = 1; i < periodsSeen.length; i++) expect(periodsSeen[i]).toBe(periodsSeen[i - 1] + 1);
      if (!extraTime) expect(periodsSeen).toEqual([1, 2]);
      if (state.homeScore !== state.awayScore && state.penaltyShootout === null) {
        expect(state.winner).toBe(state.homeScore > state.awayScore ? 'home' : 'away');
      }
      for (const p of state.players) {
        expect(Number.isFinite(p.pos.x) && Number.isFinite(p.pos.z)).toBe(true);
      }
    });

    it('BUG: goal replay early in the second half does not show frames from the first half', () => {
      const state = makeMatch('arg', 'fra', { halfLengthMinutes: 1, controlSide: 'home' });
      advanceClockWithoutGoals(state, 5000, (s) => s.phase === 'halftime');
      expect(state.phase).toBe('halftime');
      expect(state.replayBuffer.length).toBeGreaterThan(100);
      const firstHalfFrames = new Set(state.replayBuffer);

      startSecondHalf(state);
      scoreRealGoal(state, 'away'); // quick goal a couple of seconds into the 2nd half
      finishGoalCelebration(state);
      // Either no replay (too little second-half footage) or a replay made only of 2nd-half frames
      expect(['replay', 'kickoff']).toContain(state.phase);
      const shown = state.phase === 'replay' ? state.replayBuffer.slice(state.replayPlaybackIndex) : [];
      const stale = shown.filter((f) => firstHalfFrames.has(f)).length;
      expect(stale, `${stale}/${shown.length} replay frames are from the first half (players on the other ends)`).toBe(0);
    });

    // (The pause-menu "Skip to End of Half" bugs are tested against the real MatchView button in
    //  tests/agent_02_clock_ui.test.tsx.)
  });
});
