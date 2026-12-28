// @vitest-environment jsdom
/**
 * Tester 08 — human player control.
 * Covers src/render/inputManager.ts (keyboard + gamepad sampling, focus loss, key repeat, stuck keys)
 * and the engine's human-control paths (updateHumanPlayer, player switching, kickBall via human
 * pass / through / shot / lob, sprint, controlSide 'away', pause interplay in MatchView).
 */
import React from 'react';
import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

// ---- Mocks for the MatchView-level test (no WebGL / AudioContext in jsdom) ----
vi.mock('../src/render/StadiumRenderer', () => ({
  StadiumRenderer: class {
    syncAndRender() {}
    resize() {}
    dispose() {}
  },
}));
vi.mock('../src/audio/soundEngine', () => ({
  soundEngine: new Proxy({}, { get: () => () => undefined }),
}));
const stepInputs: Array<Record<string, unknown>> = [];
vi.mock('../src/game/engine', async (importOriginal) => {
  const orig = await importOriginal<typeof import('../src/game/engine')>();
  return {
    ...orig,
    stepMatch: (s: unknown, dt: number, inp: Record<string, unknown>) => {
      stepInputs.push({ ...inp });
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      return (orig.stepMatch as any)(s, dt, inp);
    },
  };
});

import { InputManager } from '../src/render/inputManager';
import { createEmptyInput, createMatchState, stepMatch, substitutePlayer, getAttackDir, triggerSetPiece } from '../src/game/engine';
import { TEAMS } from '../src/data/teams';
import { DEFAULT_SETTINGS } from '../src/modes/storage';
import { MatchView } from '../src/ui/MatchView';
import type { ControlInput, MatchSettings, MatchState, PlayerState } from '../src/game/types';
import { PITCH } from '../src/game/constants';

// ============================================================================
// Helpers
// ============================================================================
const DT = 1 / 60;

function key(type: 'keydown' | 'keyup', code: string, opts: KeyboardEventInit & { target?: EventTarget } = {}): KeyboardEvent {
  const ev = new KeyboardEvent(type, { code, bubbles: true, cancelable: true, ...opts });
  (opts.target ?? window).dispatchEvent(ev);
  return ev;
}
const down = (code: string, opts: KeyboardEventInit = {}) => key('keydown', code, opts);
const up = (code: string) => key('keyup', code);

function settings(controlSide: MatchSettings['controlSide'] = 'home'): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 4,
    timeOfDay: 'day',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: 'tele',
    extraTime: false,
    penalties: false,
    controlSide,
  } as MatchSettings;
}

function inp(over: Partial<ControlInput> = {}): ControlInput {
  return { ...createEmptyInput(), ...over };
}

function liveState(controlSide: MatchSettings['controlSide'] = 'home', seed = 4242): MatchState {
  const s = createMatchState(TEAMS[0], TEAMS[1], settings(controlSide), seed);
  s.setPiece = null;
  s.phase = 'live';
  s.bannerTimer = 0;
  return s;
}

function team(s: MatchState, side: 'home' | 'away'): PlayerState[] {
  return s.players.filter((p) => p.team === side && !p.subbedOut && !p.redCarded);
}

/** Force possession + control (bypasses non-exported giveBall/setControlledPlayer). */
function possess(s: MatchState, p: PlayerState, control = true): void {
  for (const q of s.players) {
    q.hasBall = false;
    if (control) q.isControlled = false;
  }
  s.ball.ownerId = p.id;
  p.hasBall = true;
  s.ball.pos = { x: p.pos.x + Math.cos(p.facing) * 0.62, y: PITCH.BALL_RADIUS, z: p.pos.z + Math.sin(p.facing) * 0.62 };
  s.ball.vel = { x: 0, y: 0, z: 0 };
  s.ball.lastTouchTeam = p.team;
  s.ball.lastTouchPlayerId = p.id;
  if (control) {
    s.controlledPlayerId = p.id;
    p.isControlled = true;
  }
}

function controlled(s: MatchState): PlayerState | undefined {
  return s.players.find((p) => p.id === s.controlledPlayerId);
}

function assertControlInvariants(s: MatchState): void {
  const flagged = s.players.filter((p) => p.isControlled);
  if (s.settings.controlSide === 'spectate') {
    expect(s.controlledPlayerId).toBeNull();
    expect(flagged.length).toBe(0);
    return;
  }
  expect(flagged.length).toBeLessThanOrEqual(1);
  if (s.controlledPlayerId) {
    const c = controlled(s)!;
    expect(c).toBeDefined();
    expect(c.team).toBe(s.settings.controlSide);
    expect(c.redCarded || c.subbedOut).toBe(false);
    expect(flagged[0]?.id).toBe(c.id);
  }
}

function isFiniteVec(v: { x: number; y: number; z: number }): boolean {
  return Number.isFinite(v.x) && Number.isFinite(v.y) && Number.isFinite(v.z);
}

// Gamepad stub
type PadState = { axes: number[]; pressed: Set<number>; values?: Record<number, number> };
function stubGamepad(pads: Array<PadState | null>): void {
  const make = (st: PadState | null) =>
    st && {
      connected: true,
      id: 'Test Pad',
      index: 0,
      axes: st.axes,
      buttons: Array.from({ length: 17 }, (_, i) => ({
        pressed: st.pressed.has(i),
        value: st.values?.[i] ?? (st.pressed.has(i) ? 1 : 0),
        touched: st.pressed.has(i),
      })),
    };
  Object.defineProperty(navigator, 'getGamepads', {
    configurable: true,
    value: () => pads.map(make),
  });
}
function clearGamepad(): void {
  Object.defineProperty(navigator, 'getGamepads', { configurable: true, value: () => [] });
}

// ============================================================================
// InputManager — keyboard
// ============================================================================
describe('InputManager keyboard', () => {
  let im: InputManager;
  beforeEach(() => {
    clearGamepad();
    im = new InputManager();
    im.attach();
  });
  afterEach(() => im.detach());

  it('maps WASD and arrow keys to screen directions', () => {
    const cases: Array<[string, number, number]> = [
      ['KeyW', 0, -1], ['KeyS', 0, 1], ['KeyA', -1, 0], ['KeyD', 1, 0],
      ['ArrowUp', 0, -1], ['ArrowDown', 0, 1], ['ArrowLeft', -1, 0], ['ArrowRight', 1, 0],
    ];
    for (const [code, x, z] of cases) {
      down(code);
      const o = im.sample(DT);
      expect([code, o.moveX, o.moveZ]).toEqual([code, x, z]);
      up(code);
      const o2 = im.sample(DT);
      expect([o2.moveX, o2.moveZ]).toEqual([0, 0]);
    }
  });

  it('opposite directions cancel and diagonals stay within [-1,1]', () => {
    down('KeyA'); down('KeyD');
    expect(im.sample(DT).moveX).toBe(0);
    up('KeyA'); down('KeyW');
    const o = im.sample(DT);
    expect(o.moveX).toBe(1);
    expect(o.moveZ).toBe(-1);
  });

  it('pass / through / lob / switch / skill are edge-triggered (one frame per press)', () => {
    for (const code of ['KeyJ', 'KeyX', 'Enter']) {
      down(code);
      const a = im.sample(DT);
      const b = im.sample(DT);
      expect(a.passJustPressed).toBe(true);
      expect(a.pass).toBe(true);
      expect(b.passJustPressed).toBe(false);
      expect(b.pass).toBe(true);
      up(code);
      im.sample(DT);
    }
    for (const [code, field] of [
      ['KeyL', 'throughJustPressed'], ['KeyZ', 'throughJustPressed'],
      ['KeyI', 'lobJustPressed'], ['KeyV', 'lobJustPressed'],
      ['KeyQ', 'switchPlayerJustPressed'], ['Tab', 'switchPlayerJustPressed'],
      ['KeyF', 'skillMoveJustPressed'],
    ] as const) {
      down(code);
      expect(im.sample(DT)[field]).toBe(true);
      expect(im.sample(DT)[field]).toBe(false);
      up(code);
      im.sample(DT);
    }
  });

  it('OS key auto-repeat does not re-trigger just-pressed actions', () => {
    down('KeyJ');
    expect(im.sample(DT).passJustPressed).toBe(true);
    for (let i = 0; i < 5; i++) {
      down('KeyJ', { repeat: true });
      expect(im.sample(DT).passJustPressed).toBe(false);
    }
  });

  it('BUG: auto-repeat of a key that was already held before the match started is not a fresh press', () => {
    // e.g. Enter held down after activating the "Play" button: only repeat keydowns reach the match
    down('Enter', { repeat: true });
    down('Enter', { repeat: true });
    const o = im.sample(DT);
    expect(o.passJustPressed).toBe(false);
  });

  it('a press+release between two frames still registers (fast tap)', () => {
    down('KeyJ'); up('KeyJ');
    expect(im.sample(DT).passJustPressed).toBe(true);
    down('KeyK'); up('KeyK');
    const o = im.sample(DT);
    expect(o.shootJustReleased).toBe(true);
    expect(o.shoot).toBe(false);
    expect(im.sample(DT).shootJustReleased).toBe(false);
  });

  it('shot charge accumulates while held, is capped, reported once on release, then resets', () => {
    down('Space');
    let o = im.sample(0.2);
    expect(o.shoot).toBe(true);
    expect(o.shootJustReleased).toBe(false);
    for (let i = 0; i < 3; i++) o = im.sample(0.1);
    expect(o.shootHoldTime).toBeCloseTo(0.5, 5);
    up('Space');
    o = im.sample(DT);
    expect(o.shootJustReleased).toBe(true);
    expect(o.shootHoldTime).toBeCloseTo(0.5, 5);
    o = im.sample(DT);
    expect(o.shootJustReleased).toBe(false);
    expect(o.shootHoldTime).toBe(0);
    // cap
    down('KeyK');
    for (let i = 0; i < 100; i++) o = im.sample(0.05);
    expect(o.shootHoldTime).toBeLessThanOrEqual(1.2 + 1e-9);
    up('KeyK');
    expect(im.sample(DT).shootJustReleased).toBe(true);
  });

  it('window blur clears held keys (no stuck movement/sprint) and does not fire a shot', () => {
    down('KeyD'); down('ShiftLeft'); down('KeyK');
    im.sample(0.3);
    window.dispatchEvent(new Event('blur'));
    // keyups are lost while unfocused
    const o = im.sample(DT);
    expect(o.moveX).toBe(0);
    expect(o.sprint).toBe(false);
    expect(o.shoot).toBe(false);
    expect(o.shootJustReleased).toBe(false);
    // the key can be pressed again normally after refocus
    down('KeyD');
    expect(im.sample(DT).moveX).toBe(1);
  });

  it('keys typed into form fields are ignored', () => {
    const input = document.createElement('input');
    document.body.appendChild(input);
    key('keydown', 'KeyD', { target: input });
    key('keydown', 'KeyJ', { target: input });
    const o = im.sample(DT);
    expect(o.moveX).toBe(0);
    expect(o.passJustPressed).toBe(false);
    input.remove();
  });

  it('pause and camera callbacks fire once per press, not on key repeat', () => {
    im.detach();
    const onPause = vi.fn();
    const onCamera = vi.fn();
    im.attach({ onPause, onCamera });
    down('Escape'); down('Escape', { repeat: true }); up('Escape');
    down('KeyP'); up('KeyP');
    down('KeyC'); down('KeyC', { repeat: true }); up('KeyC');
    expect(onPause).toHaveBeenCalledTimes(2);
    expect(onCamera).toHaveBeenCalledTimes(1);
  });

  it('detach stops listening and clears state', () => {
    down('KeyD');
    im.detach();
    expect(im.sample(DT).moveX).toBe(0);
    down('KeyA');
    expect(im.sample(DT).moveX).toBe(0);
    im.attach();
  });

  it('sprint maps to both shift keys', () => {
    down('ShiftRight');
    expect(im.sample(DT).sprint).toBe(true);
    up('ShiftRight');
    expect(im.sample(DT).sprint).toBe(false);
  });
});

// ============================================================================
// InputManager — gamepad (mapping documented in the pause-menu Controls table)
// ============================================================================
describe('InputManager gamepad', () => {
  let im: InputManager;
  beforeEach(() => {
    im = new InputManager();
    im.attach();
  });
  afterEach(() => {
    im.detach();
    clearGamepad();
  });

  it('left stick moves with a deadzone; RT sprints', () => {
    stubGamepad([{ axes: [0.1, -0.1], pressed: new Set() }]);
    let o = im.sample(DT);
    expect([o.moveX, o.moveZ]).toEqual([0, 0]);
    stubGamepad([{ axes: [0.8, -0.6], pressed: new Set(), values: { 7: 0.9 } }]);
    o = im.sample(DT);
    expect(o.moveX).toBeCloseTo(0.8);
    expect(o.moveZ).toBeCloseTo(-0.6);
    expect(o.sprint).toBe(true);
  });

  it('B held then released charges and fires a shot', () => {
    stubGamepad([{ axes: [0, 0], pressed: new Set([1]) }]);
    im.sample(0.3);
    im.sample(0.3);
    stubGamepad([{ axes: [0, 0], pressed: new Set() }]);
    const o = im.sample(DT);
    expect(o.shootJustReleased).toBe(true);
    expect(o.shootHoldTime).toBeCloseTo(0.6, 5);
  });

  it('BUG: gamepad A (pass) produces passJustPressed — the engine only acts on the edge', () => {
    stubGamepad([{ axes: [0, 0], pressed: new Set([0]) }]);
    const first = im.sample(DT);
    const second = im.sample(DT);
    expect(first.passJustPressed).toBe(true);
    expect(second.passJustPressed).toBe(false);
  });

  it('BUG: gamepad Y (through ball) and X (lob) produce their just-pressed edges', () => {
    stubGamepad([{ axes: [0, 0], pressed: new Set([3]) }]);
    expect(im.sample(DT).throughJustPressed).toBe(true);
    stubGamepad([{ axes: [0, 0], pressed: new Set() }]);
    im.sample(DT);
    stubGamepad([{ axes: [0, 0], pressed: new Set([2]) }]);
    expect(im.sample(DT).lobJustPressed).toBe(true);
  });

  it('BUG: holding LB switches player once, not every frame', () => {
    stubGamepad([{ axes: [0, 0], pressed: new Set([4]) }]);
    const frames = Array.from({ length: 10 }, () => im.sample(DT).switchPlayerJustPressed);
    expect(frames.filter(Boolean).length).toBe(1);
  });

  it('BUG: documented RS-click (skill move) and Start (pause) buttons work', () => {
    im.detach();
    const onPause = vi.fn();
    im.attach({ onPause });
    stubGamepad([{ axes: [0, 0], pressed: new Set([10]) }]);
    expect(im.sample(DT).skillMoveJustPressed).toBe(true);
    stubGamepad([{ axes: [0, 0], pressed: new Set([9]) }]);
    im.sample(DT);
    im.sample(DT);
    expect(onPause).toHaveBeenCalledTimes(1);
  });

  it('BUG: a controller that is not in slot 0 (e.g. after a reconnect) is still read', () => {
    stubGamepad([null, { axes: [1, 0], pressed: new Set() }]);
    expect(im.sample(DT).moveX).toBeCloseTo(1);
  });
});

// ============================================================================
// Engine — human player control
// ============================================================================
describe('engine human control: movement and sprint', () => {
  it('stick input moves the controlled player in that screen direction', () => {
    const s = liveState('home');
    const p = team(s, 'home').find((q) => q.assignedPosition !== 'GK')!;
    possess(s, p);
    const x0 = p.pos.x;
    const z0 = p.pos.z;
    for (let i = 0; i < 30; i++) stepMatch(s, DT, inp({ moveX: 1 }));
    expect(p.pos.x).toBeGreaterThan(x0 + 1);
    expect(Math.abs(p.pos.z - z0)).toBeLessThan(0.5);
    const z1 = p.pos.z;
    for (let i = 0; i < 30; i++) stepMatch(s, DT, inp({ moveZ: -1 }));
    expect(p.pos.z).toBeLessThan(z1 - 1);
  });

  it('diagonal movement is not faster than straight movement', () => {
    const run = (mx: number, mz: number) => {
      const s = liveState('home');
      const p = team(s, 'home').find((q) => q.assignedPosition === 'CM' || q.assignedPosition === 'CDM') ?? team(s, 'home')[5];
      possess(s, p);
      p.pos = { x: -20, y: 0, z: 0 };
      for (let i = 0; i < 40; i++) stepMatch(s, DT, inp({ moveX: mx, moveZ: mz }));
      return Math.hypot(p.vel.x, p.vel.z);
    };
    const straight = run(1, 0);
    const diag = run(1, 1);
    expect(diag).toBeLessThanOrEqual(straight * 1.01);
  });

  it('sprint is faster, drains stamina, and is unavailable when exhausted', () => {
    const speed = (sprint: boolean, stamina: number) => {
      const s = liveState('home');
      const p = team(s, 'home')[6];
      possess(s, p);
      p.pos = { x: -30, y: 0, z: 0 };
      p.stamina = stamina;
      for (let i = 0; i < 40; i++) stepMatch(s, DT, inp({ moveX: 1, sprint }));
      return { v: Math.hypot(p.vel.x, p.vel.z), stamina: p.stamina, sprinting: p.isSprinting };
    };
    const jog = speed(false, 90);
    const spr = speed(true, 90);
    expect(spr.v).toBeGreaterThan(jog.v * 1.1);
    expect(spr.stamina).toBeLessThan(90);
    const tired = speed(true, 6);
    expect(tired.sprinting).toBe(false);
  });

  it('sprint button without a direction does not set the sprint state', () => {
    const s = liveState('home');
    const p = team(s, 'home')[6];
    possess(s, p);
    stepMatch(s, DT, inp({ sprint: true }));
    expect(p.isSprinting).toBe(false);
  });
});

describe('engine human control: kicking', () => {
  it('pass goes towards the team-mate in the aimed direction and counts an attempt', () => {
    const s = liveState('home');
    const home = team(s, 'home').filter((q) => q.assignedPosition !== 'GK');
    const passer = home[0];
    const mate = home[1];
    passer.pos = { x: 0, y: 0, z: 0 };
    passer.facing = 0;
    mate.pos = { x: 0, y: 0, z: 15 }; // straight "down" the screen
    // move everyone else out of the cone
    for (const q of s.players) if (q !== passer && q !== mate) q.pos = { x: -40, y: 0, z: q.team === 'home' ? -30 : -25 };
    possess(s, passer);
    const before = s.stats.home.passesAttempted;
    stepMatch(s, DT, inp({ moveZ: 1, passJustPressed: true, pass: true }));
    expect(s.ball.ownerId).toBeNull();
    expect(passer.hasBall).toBe(false);
    expect(s.ball.vel.z).toBeGreaterThan(5);
    expect(Math.abs(s.ball.vel.x)).toBeLessThan(Math.abs(s.ball.vel.z) * 0.3);
    expect(s.stats.home.passesAttempted).toBe(before + 1);
  });

  it('shot goes towards the opponent goal, and a longer hold shoots harder', () => {
    const shotSpeed = (hold: number) => {
      const s = liveState('home');
      const p = team(s, 'home').find((q) => q.assignedPosition === 'ST') ?? team(s, 'home')[10];
      p.pos = { x: 30, y: 0, z: 0 };
      p.facing = 0;
      possess(s, p);
      const shots = s.stats.home.shots;
      stepMatch(s, DT, inp({ shootJustReleased: true, shootHoldTime: hold }));
      expect(s.stats.home.shots).toBe(shots + 1);
      expect(s.ball.ownerId).toBeNull();
      expect(s.ball.vel.x * getAttackDir(s, 'home')).toBeGreaterThan(0);
      return Math.hypot(s.ball.vel.x, s.ball.vel.z);
    };
    expect(shotSpeed(0.8)).toBeGreaterThan(shotSpeed(0.05) + 3);
  });

  it('shot charge gauge rises while holding with the ball and resets after the shot', () => {
    const s = liveState('home');
    const p = team(s, 'home')[9];
    possess(s, p);
    stepMatch(s, DT, inp({ shoot: true, shootHoldTime: 0.425 }));
    expect(s.chargePower).toBeCloseTo(0.5, 2);
    stepMatch(s, DT, inp({ shootJustReleased: true, shootHoldTime: 0.425 }));
    expect(s.chargePower).toBe(0);
  });

  it('lob is lofted much higher than a ground pass', () => {
    const s = liveState('home');
    const p = team(s, 'home')[6];
    p.pos = { x: -10, y: 0, z: 0 };
    possess(s, p);
    stepMatch(s, DT, inp({ moveX: 1, lobJustPressed: true, lob: true }));
    expect(s.ball.ownerId).toBeNull();
    expect(s.ball.vel.y).toBeGreaterThan(5);
  });

  it('through ball is played into space ahead of the receiver (towards the opponent goal)', () => {
    const s = liveState('home');
    const p = team(s, 'home')[6];
    p.pos = { x: -5, y: 0, z: 0 };
    possess(s, p);
    stepMatch(s, DT, inp({ throughJustPressed: true, throughBall: true }));
    expect(s.ball.ownerId).toBeNull();
    expect(s.ball.vel.x * getAttackDir(s, 'home')).toBeGreaterThan(0);
  });

  it('BUG: through ball follows the aimed direction instead of always picking the AI-preferred runner', () => {
    const s = liveState('home');
    const home = team(s, 'home').filter((q) => q.assignedPosition !== 'GK');
    const p = home[0];
    const left = home[1];
    const right = home[2];
    for (const q of s.players) if (q !== p && q !== left && q !== right) q.pos = { x: -45, y: 0, z: q.team === 'home' ? 30 : 25 };
    p.pos = { x: 0, y: 0, z: 0 };
    p.facing = 0;
    // Runner on the far side (z = -14) is further forward, so the AI scorer prefers him;
    // the user aims at the other runner (z = +14).
    left.pos = { x: 20, y: 0, z: -14 };
    right.pos = { x: 12, y: 0, z: 14 };
    possess(s, p);
    stepMatch(s, DT, inp({ moveX: 0.5, moveZ: 1, throughJustPressed: true, throughBall: true }));
    expect(s.ball.ownerId).toBeNull();
    // ball should travel towards +z (where the user aimed), not -z
    expect(s.ball.vel.z).toBeGreaterThan(0);
  });

  it('BUG: a human direct free kick goes to the side the user aims at', () => {
    const results: number[] = [];
    for (const seed of [1, 2, 3, 4, 5, 6, 7, 8]) {
      const s = liveState('home', seed);
      const dir = getAttackDir(s, 'home');
      triggerSetPiece(s, 'free-kick', 'home', { x: dir * 26, y: 0, z: 0 });
      expect(s.phase).toBe('set-piece');
      // aim towards +z (screen-down post) for a few frames, then hold & release shoot
      for (let i = 0; i < 10; i++) stepMatch(s, DT, inp({ moveZ: 1 }));
      stepMatch(s, DT, inp({ moveZ: 1, shootJustReleased: true, shootHoldTime: 0.6 }));
      expect(s.phase).toBe('live');
      results.push(s.ball.vel.z);
    }
    // every kick should start out towards the aimed (+z) side
    expect(results.filter((vz) => vz <= 0)).toEqual([]);
  });

  it('pressing pass without the ball far from it switches to a better-placed player', () => {
    const s = liveState('home');
    const opp = team(s, 'away')[6];
    possess(s, opp, false);
    const far = team(s, 'home').filter((q) => q.assignedPosition !== 'GK').sort(
      (a, b) => Math.hypot(b.pos.x - s.ball.pos.x, b.pos.z - s.ball.pos.z) - Math.hypot(a.pos.x - s.ball.pos.x, a.pos.z - s.ball.pos.z),
    )[0];
    for (const q of s.players) q.isControlled = false;
    s.controlledPlayerId = far.id;
    far.isControlled = true;
    stepMatch(s, DT, inp({ passJustPressed: true, pass: true }));
    expect(s.controlledPlayerId).not.toBe(far.id);
    assertControlInvariants(s);
  });
});

describe('engine human control: switching', () => {
  it('manual switch while defending picks a different outfield team-mate (never the keeper)', () => {
    const s = liveState('home');
    const opp = team(s, 'away')[8];
    possess(s, opp, false);
    stepMatch(s, DT, inp());
    const seen = new Set<string>();
    for (let i = 0; i < 6; i++) {
      const before = s.controlledPlayerId;
      stepMatch(s, DT, inp({ switchPlayerJustPressed: true }));
      const c = controlled(s)!;
      expect(c.id).not.toBe(before);
      expect(c.assignedPosition).not.toBe('GK');
      assertControlInvariants(s);
      seen.add(c.id);
    }
    expect(seen.size).toBeGreaterThanOrEqual(2);
  });

  it('manual switch is ignored while your own team has the ball', () => {
    const s = liveState('home');
    const p = team(s, 'home')[7];
    possess(s, p);
    stepMatch(s, DT, inp({ switchPlayerJustPressed: true }));
    expect(s.controlledPlayerId).toBe(p.id);
  });

  it('control auto-switches to a team-mate who receives the ball', () => {
    const s = liveState('home');
    const home = team(s, 'home').filter((q) => q.assignedPosition !== 'GK');
    const passer = home[0];
    const mate = home[1];
    for (const q of s.players) if (q !== passer && q !== mate) q.pos = { x: 45, y: 0, z: q.team === 'home' ? 30 : -30 };
    passer.pos = { x: -10, y: 0, z: 0 };
    mate.pos = { x: 2, y: 0, z: 0 };
    possess(s, passer);
    stepMatch(s, DT, inp({ moveX: 1, passJustPressed: true, pass: true }));
    for (let i = 0; i < 120 && s.ball.ownerId !== mate.id; i++) stepMatch(s, DT, inp());
    expect(s.ball.ownerId).toBe(mate.id);
    expect(s.controlledPlayerId).toBe(mate.id);
  });

  it('BUG: after the human-controlled goalkeeper passes and the ball is intercepted, the user is not left controlling the keeper', () => {
    const s = liveState('home');
    const gk = team(s, 'home').find((q) => q.assignedPosition === 'GK')!;
    const opp = team(s, 'away').find((q) => q.assignedPosition !== 'GK')!;
    for (const q of s.players) if (q !== gk && q !== opp) q.pos = { x: 30, y: 0, z: q.team === 'home' ? 25 : -25 };
    gk.pos = { x: -46, y: 0, z: 0 };
    gk.facing = 0;
    opp.pos = { x: -38, y: 0, z: 0 }; // stands in the passing lane
    // (fixer A) keep the interceptor from shooting at once: otherwise the keeper may legitimately catch
    // that shot and win the ball back, and a keeper holding the ball is rightly user-controlled again.
    opp.aiDecisionTimer = 5;
    possess(s, gk);
    expect(controlled(s)!.assignedPosition).toBe('GK');
    stepMatch(s, DT, inp({ moveX: 1, passJustPressed: true, pass: true }));
    expect(s.ball.ownerId).toBeNull();
    for (let i = 0; i < 60 && s.ball.ownerId !== opp.id; i++) stepMatch(s, DT, inp({ moveX: 1 }));
    expect(s.ball.ownerId).toBe(opp.id); // interception happened
    for (let i = 0; i < 30; i++) stepMatch(s, DT, inp({ moveX: 1 })); // user keeps chasing with the stick
    const c = controlled(s)!;
    // The keeper should not be dragged out of goal by the user's stick after his pass was cut out.
    expect(c.assignedPosition).not.toBe('GK');
  });

  it('substituting the controlled player hands control to the substitute', () => {
    const s = liveState('home');
    const p = team(s, 'home')[5];
    possess(s, p);
    const res = substitutePlayer(s, 'home', p.id, s.homeBench[0].id);
    expect(res.ok).toBe(true);
    const c = controlled(s)!;
    expect(c.data.id).not.toBe(p.data.id);
    expect(p.isControlled).toBe(false);
    stepMatch(s, DT, inp({ moveX: 1 }));
    assertControlInvariants(s);
  });

  it('a red-carded controlled player loses control to a team-mate', () => {
    const s = liveState('home');
    const p = team(s, 'home')[5];
    possess(s, p);
    p.redCarded = true;
    stepMatch(s, DT, inp());
    stepMatch(s, DT, inp()); // (one transient frame with no controlled player is tolerated)
    assertControlInvariants(s);
    expect(s.controlledPlayerId).not.toBe(p.id);
    expect(s.controlledPlayerId).not.toBeNull();
  });
});

describe('engine human control: control sides', () => {
  it("controlSide 'away': user controls an away player and shoots at the correct goal", () => {
    const s = liveState('away');
    stepMatch(s, DT, inp());
    expect(controlled(s)?.team).toBe('away');
    const st = team(s, 'away').find((q) => q.assignedPosition === 'ST') ?? team(s, 'away')[10];
    const dir = getAttackDir(s, 'away');
    st.pos = { x: dir * 30, y: 0, z: 0 };
    st.facing = dir === 1 ? 0 : Math.PI;
    possess(s, st);
    const x0 = st.pos.x;
    for (let i = 0; i < 20; i++) stepMatch(s, DT, inp({ moveX: -1 }));
    expect(st.pos.x).toBeLessThan(x0 - 0.5); // stick left → screen left, regardless of side
    stepMatch(s, DT, inp({ shootJustReleased: true, shootHoldTime: 0.5 }));
    expect(s.ball.vel.x * dir).toBeGreaterThan(0);
    expect(s.stats.away.shots).toBe(1);
    expect(s.stats.home.shots).toBe(0);
  });

  it("controlSide 'away': home kickoff leaves an away player selected; away kickoff is user-triggered", () => {
    const s = createMatchState(TEAMS[2], TEAMS[3], settings('away'), 99);
    expect(controlled(s)?.team).toBe('away');
    expect(s.setPiece?.team).toBe('home');
  });

  it('human kickoff is taken as soon as pass is pressed', () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings('home'), 7);
    expect(s.phase).toBe('kickoff');
    stepMatch(s, DT, inp());
    expect(s.phase).toBe('kickoff');
    stepMatch(s, DT, inp({ passJustPressed: true, pass: true }));
    expect(s.phase).toBe('live');
    expect(s.ball.ownerId).toBeNull();
  });

  it("controlSide 'spectate': nobody is ever controlled and input is ignored", () => {
    const s = createMatchState(TEAMS[0], TEAMS[1], settings('spectate'), 11);
    for (let i = 0; i < 600; i++) stepMatch(s, DT, inp({ moveX: 1, switchPlayerJustPressed: i % 10 === 0 }));
    assertControlInvariants(s);
  });

  for (const side of ['home', 'away'] as const) {
    it(`long fuzz run (${side}): control invariants hold and nothing goes NaN`, () => {
      const s = createMatchState(TEAMS[4], TEAMS[5], settings(side), 1234 + (side === 'away' ? 1 : 0));
      let rng = 99;
      const r = () => ((rng = (rng * 1103515245 + 12345) & 0x7fffffff) / 0x7fffffff);
      let hold = 0;
      let shootDown = false;
      for (let i = 0; i < 6000; i++) {
        const k = r();
        const o = inp({ moveX: Math.round(r() * 2 - 1), moveZ: Math.round(r() * 2 - 1), sprint: r() < 0.4 });
        if (k < 0.02) Object.assign(o, { passJustPressed: true, pass: true });
        else if (k < 0.03) Object.assign(o, { throughJustPressed: true, throughBall: true });
        else if (k < 0.04) Object.assign(o, { lobJustPressed: true, lob: true });
        else if (k < 0.05) o.switchPlayerJustPressed = true;
        else if (k < 0.06) o.skillMoveJustPressed = true;
        if (!shootDown && r() < 0.01) shootDown = true;
        if (shootDown) {
          hold += DT;
          if (r() < 0.04) {
            o.shootJustReleased = true;
            o.shootHoldTime = Math.min(1.2, hold);
            shootDown = false;
            hold = 0;
          } else {
            o.shoot = true;
            o.shootHoldTime = Math.min(1.2, hold);
          }
        }
        if (s.phase === 'halftime') {
          // eslint-disable-next-line @typescript-eslint/no-var-requires
          break;
        }
        stepMatch(s, DT, o);
        if (i % 50 === 0) assertControlInvariants(s);
        if (i % 200 === 0) {
          for (const p of s.players) expect(isFiniteVec(p.pos) && isFiniteVec(p.vel)).toBe(true);
          expect(isFiniteVec(s.ball.pos) && isFiniteVec(s.ball.vel)).toBe(true);
          expect(Number.isFinite(s.chargePower)).toBe(true);
        }
      }
      assertControlInvariants(s);
      // user actually did things
      const st = s.stats[side];
      expect(st.passesAttempted + st.shots + st.tackles).toBeGreaterThan(0);
    });
  }
});

// ============================================================================
// MatchView — input while paused
// ============================================================================
describe('MatchView input & pause interplay', () => {
  let rafCbs: Array<FrameRequestCallback> = [];
  let now = 0;
  const frame = (n = 1) => {
    for (let i = 0; i < n; i++) {
      const cbs = rafCbs;
      rafCbs = [];
      now += 16.7;
      act(() => cbs.forEach((cb) => cb(now)));
    }
  };

  beforeEach(() => {
    clearGamepad();
    stepInputs.length = 0;
    rafCbs = [];
    now = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => {
      rafCbs.push(cb);
      return rafCbs.length;
    });
    vi.stubGlobal('cancelAnimationFrame', () => undefined);
    vi.spyOn(performance, 'now').mockImplementation(() => now);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  function mount() {
    return render(
      React.createElement(MatchView, {
        homeTeam: TEAMS[0],
        awayTeam: TEAMS[1],
        matchSettings: settings('home'),
        appSettings: { ...DEFAULT_SETTINGS },
        onExit: () => undefined,
        onFinishMatch: () => undefined,
        onToggleMute: () => undefined,
      }),
    );
  }

  it('keyboard input reaches stepMatch while the match is running', () => {
    mount();
    frame(2);
    act(() => { down('KeyD'); });
    frame(1);
    expect(stepInputs[stepInputs.length - 1].moveX).toBe(1);
    act(() => { up('KeyD'); });
  });

  it('BUG: buttons pressed while paused do not fire as game actions after resuming', () => {
    const view = mount();
    frame(3);
    act(() => { down('Escape'); up('Escape'); });
    frame(1);
    expect(view.queryByTestId('pause-modal')).not.toBeNull();
    const countWhilePaused = stepInputs.length;
    // user taps Space (shoot) and J (pass) while looking at the pause menu
    act(() => { down('Space'); up('Space'); down('KeyJ'); up('KeyJ'); });
    frame(2);
    expect(stepInputs.length).toBe(countWhilePaused); // engine is frozen
    act(() => { down('Escape'); up('Escape'); });
    frame(1);
    expect(view.queryByTestId('pause-modal')).toBeNull();
    const firstAfterResume = stepInputs[countWhilePaused];
    expect(firstAfterResume).toBeDefined();
    expect(firstAfterResume.shootJustReleased).toBe(false);
    expect(firstAfterResume.passJustPressed).toBe(false);
  });

  it('BUG: Tab/Space keep their default behaviour on pause-menu buttons (keyboard menu navigation)', () => {
    const view = mount();
    frame(2);
    act(() => { down('Escape'); up('Escape'); });
    frame(1);
    const resume = view.container.querySelector('#btn-resume-match') as HTMLButtonElement;
    expect(resume).not.toBeNull();
    resume.focus();
    let tabEv!: KeyboardEvent;
    let spaceEv!: KeyboardEvent;
    act(() => {
      tabEv = key('keydown', 'Tab', { target: resume });
      key('keyup', 'Tab', { target: resume });
      spaceEv = key('keydown', 'Space', { target: resume });
      key('keyup', 'Space', { target: resume });
    });
    expect(tabEv.defaultPrevented).toBe(false);
    expect(spaceEv.defaultPrevented).toBe(false);
  });
});
