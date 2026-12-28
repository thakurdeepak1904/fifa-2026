// @vitest-environment jsdom
/**
 * Control scheme and pass/shot assist settings actually change gameplay.
 */
import React from 'react';
import { describe, it, expect, afterEach, vi } from 'vitest';
import { render, act, cleanup } from '@testing-library/react';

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

import { InputManager } from '../src/render/inputManager';
import { getKeyBindings, KEY_BINDINGS } from '../src/render/keyBindings';
import { createEmptyInput, createMatchState, stepMatch } from '../src/game/engine';
import { TEAMS } from '../src/data/teams';
import { DEFAULT_SETTINGS } from '../src/modes/storage';
import { MatchView } from '../src/ui/MatchView';
import { PITCH } from '../src/game/constants';
import type { AssistLevel, ControlInput, MatchSettings, MatchState, PlayerState } from '../src/game/types';

const DT = 1 / 60;
const key = (type: 'keydown' | 'keyup', code: string) =>
  window.dispatchEvent(new KeyboardEvent(type, { code, bubbles: true, cancelable: true }));

function withInput(scheme: 'wasd' | 'arrows', fn: (im: InputManager) => void) {
  const im = new InputManager();
  im.setScheme(scheme);
  im.attach();
  try { fn(im); } finally { im.detach(); }
}

afterEach(() => cleanup());

describe('control scheme', () => {
  it('wasd: WASD moves and J / K / L / I are pass, shoot, through and lob', () => {
    withInput('wasd', (im) => {
      key('keydown', 'KeyW'); key('keydown', 'KeyJ');
      let s = im.sample(DT);
      expect(s.moveZ).toBe(-1);
      expect(s.passJustPressed).toBe(true);
      key('keyup', 'KeyW'); key('keyup', 'KeyJ');
      key('keydown', 'KeyL'); key('keydown', 'KeyI');
      s = im.sample(DT);
      expect(s.throughJustPressed).toBe(true);
      expect(s.lobJustPressed).toBe(true);
      key('keyup', 'KeyL'); key('keyup', 'KeyI');
      key('keydown', 'KeyK');
      expect(im.sample(0.3).shoot).toBe(true);
      key('keyup', 'KeyK');
      s = im.sample(DT);
      expect(s.shootJustReleased).toBe(true);
      expect(s.shootHoldTime).toBeGreaterThan(0.25);
    });
  });

  it('wasd: arrow keys also move', () => {
    withInput('wasd', (im) => {
      key('keydown', 'ArrowRight');
      expect(im.sample(DT).moveX).toBe(1);
    });
  });

  it('arrows: only the arrow keys move, and W/A/S/D become through, lob, pass and shoot', () => {
    withInput('arrows', (im) => {
      key('keydown', 'KeyW');
      let s = im.sample(DT);
      expect(s.moveZ).toBe(0);
      expect(s.throughJustPressed).toBe(true);
      key('keyup', 'KeyW');
      key('keydown', 'KeyS'); key('keydown', 'KeyA');
      s = im.sample(DT);
      expect(s.moveZ).toBe(0);
      expect(s.moveX).toBe(0);
      expect(s.passJustPressed).toBe(true);
      expect(s.lobJustPressed).toBe(true);
      key('keyup', 'KeyS'); key('keyup', 'KeyA');
      key('keydown', 'KeyD');
      s = im.sample(0.2);
      expect(s.moveX).toBe(0);
      expect(s.shoot).toBe(true);
      key('keyup', 'KeyD');
      expect(im.sample(DT).shootJustReleased).toBe(true);
      key('keydown', 'ArrowUp'); key('keydown', 'ArrowLeft');
      s = im.sample(DT);
      expect(s.moveZ).toBe(-1);
      expect(s.moveX).toBe(-1);
    });
  });

  it('arrows: J and K do nothing', () => {
    withInput('arrows', (im) => {
      key('keydown', 'KeyJ'); key('keydown', 'KeyK');
      const s = im.sample(DT);
      expect(s.passJustPressed).toBe(false);
      expect(s.shoot).toBe(false);
    });
  });

  it('changing scheme drops keys held under the old layout', () => {
    withInput('wasd', (im) => {
      key('keydown', 'KeyD');
      expect(im.sample(DT).moveX).toBe(1);
      im.setScheme('arrows');
      const s = im.sample(DT);
      expect(s.moveX).toBe(0);
      expect(s.shoot).toBe(false);
    });
  });

  it('an unknown scheme falls back to wasd', () => {
    expect(getKeyBindings('bogus')).toBe(KEY_BINDINGS.wasd);
    const im = new InputManager();
    im.setScheme('bogus' as never);
    expect(im.getScheme()).toBe('wasd');
  });

  it('the in-match controls hint shows the keys for the chosen scheme', () => {
    const settings: MatchSettings = {
      difficulty: 'professional', halfLengthMinutes: 2, timeOfDay: 'night', weather: 'clear', stadiumId: 'metlife',
      camera: 'tele', extraTime: false, penalties: false, controlSide: 'home',
    };
    let q = new Map<number, FrameRequestCallback>();
    let id = 0;
    vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { id += 1; q.set(id, cb); return id; });
    vi.stubGlobal('cancelAnimationFrame', (n: number) => { q.delete(n); });
    let now = 0;
    const frames = (n: number) => {
      for (let i = 0; i < n; i++) {
        const batch = [...q.values()];
        q = new Map();
        now += 50;
        act(() => { for (const cb of batch) cb(now); });
      }
    };
    const view = (scheme: 'wasd' | 'arrows') => {
      let r!: ReturnType<typeof render>;
      act(() => {
        r = render(
          <MatchView homeTeam={TEAMS[0]} awayTeam={TEAMS[1]} matchSettings={settings}
            appSettings={{ ...DEFAULT_SETTINGS, controlScheme: scheme, showControlsHint: true }}
            onExit={() => {}} onFinishMatch={() => {}} onToggleMute={() => {}} />,
        );
      });
      frames(10);
      const text = r.container.querySelector('.controls-bar')?.textContent ?? '';
      r.unmount();
      return text;
    };
    const arrows = view('arrows');
    expect(arrows).toContain('ArrowsMove');
    expect(arrows).toContain('SPass');
    expect(arrows).toContain('D/SpaceShoot');
    const wasd = view('wasd');
    expect(wasd).toContain('WASD / ArrowsMove');
    expect(wasd).toContain('JPass');
    vi.unstubAllGlobals();
  });
});

// ---------------------------------------------------------------------------
// Assist level (engine)
// ---------------------------------------------------------------------------
function liveState(assist?: AssistLevel, seed = 777): MatchState {
  const s = createMatchState(TEAMS[0], TEAMS[1], {
    difficulty: 'professional', halfLengthMinutes: 4, timeOfDay: 'day', weather: 'clear', stadiumId: 'metlife',
    camera: 'tele', extraTime: false, penalties: false, controlSide: 'home', ...(assist ? { assistLevel: assist } : {}),
  }, seed);
  s.setPiece = null;
  s.phase = 'live';
  s.bannerTimer = 0;
  return s;
}
const inp = (o: Partial<ControlInput> = {}): ControlInput => ({ ...createEmptyInput(), ...o });
const team = (s: MatchState, side: 'home' | 'away') => s.players.filter((p) => p.team === side && !p.subbedOut && !p.redCarded);

function possess(s: MatchState, p: PlayerState): void {
  for (const q of s.players) { q.hasBall = false; q.isControlled = false; }
  s.ball.ownerId = p.id;
  p.hasBall = true;
  s.ball.pos = { x: p.pos.x + Math.cos(p.facing) * 0.62, y: PITCH.BALL_RADIUS, z: p.pos.z + Math.sin(p.facing) * 0.62 };
  s.ball.vel = { x: 0, y: 0, z: 0 };
  s.ball.lastTouchTeam = p.team;
  s.ball.lastTouchPlayerId = p.id;
  s.controlledPlayerId = p.id;
  p.isControlled = true;
}

/** Passer at the centre aiming along +X; one mate placed at `angleDeg` off the aim, everyone else far away. */
function passSetup(assist: AssistLevel | undefined, angleDeg: number) {
  const s = liveState(assist);
  const home = team(s, 'home');
  const passer = home.find((q) => q.assignedPosition !== 'GK')!;
  const mate = home.find((q) => q !== passer && q.assignedPosition !== 'GK')!;
  for (const q of s.players) if (q !== passer && q !== mate) q.pos = { x: -45, y: 0, z: q.team === 'home' ? -30 : 30 };
  passer.pos = { x: 0, y: 0, z: 0 };
  passer.facing = 0;
  const a = (angleDeg * Math.PI) / 180;
  mate.pos = { x: Math.cos(a) * 15, y: 0, z: Math.sin(a) * 15 };
  mate.vel = { x: 0, y: 0, z: 0 };
  possess(s, passer);
  stepMatch(s, DT, inp({ moveX: 1, passJustPressed: true, pass: true }));
  const angle = (Math.atan2(s.ball.vel.z, s.ball.vel.x) * 180) / Math.PI;
  return { s, angle };
}

describe('pass assist', () => {
  it('assisted (and the default with no setting) finds a mate 40 degrees off the aim', () => {
    for (const assist of ['assisted', undefined] as const) {
      const { angle } = passSetup(assist, 40);
      expect(angle).toBeGreaterThan(30);
      expect(angle).toBeLessThan(50);
    }
  });

  it('semi only targets a mate close to the aim', () => {
    expect(passSetup('semi', 40).angle).toBeLessThan(8); // too far off: plays it along the aim
    const close = passSetup('semi', 15).angle;
    expect(close).toBeGreaterThan(9);
    expect(close).toBeLessThan(21);
  });

  it('manual plays the pass along the aim, never to a nearby mate', () => {
    expect(Math.abs(passSetup('manual', 15).angle)).toBeLessThan(6);
    expect(Math.abs(passSetup('manual', 40).angle)).toBeLessThan(6);
  });
});

describe('shot assist', () => {
  function shoot(assist: AssistLevel, moveX: number, moveZ: number, seed = 777) {
    const s = liveState(assist, seed);
    const dir = s.homeAttackDir;
    const st = team(s, 'home').find((q) => q.assignedPosition === 'ST') ?? team(s, 'home')[10];
    for (const q of s.players) if (q !== st) q.pos = { x: -dir * 40, y: 0, z: q.team === 'home' ? -30 : 30 };
    st.pos = { x: dir * 30, y: 0, z: 0 };
    st.facing = dir > 0 ? 0 : Math.PI;
    possess(s, st);
    stepMatch(s, DT, inp({ moveX: moveX * dir, moveZ, shoot: true, shootHoldTime: 0.5 }));
    stepMatch(s, DT, inp({ moveX: moveX * dir, moveZ, shootJustReleased: true, shootHoldTime: 0.5 }));
    return { s, dir };
  }

  it('assisted: even aiming backwards, the shot still goes at goal', () => {
    const { s, dir } = shoot('assisted', -1, 0);
    expect(s.ball.vel.x * dir).toBeGreaterThan(5);
  });

  it('manual: aiming backwards sends the ball backwards', () => {
    const { s, dir } = shoot('manual', -1, 0);
    expect(s.ball.vel.x * dir).toBeLessThan(-5);
  });

  it('manual: a diagonal aim misses the goal wide, assisted keeps it on target', () => {
    // From 22.5 m out, a 45-degree aim crosses the goal line ~22 m wide of the centre.
    const manual = shoot('manual', 1, 1).s;
    const ratio = manual.ball.vel.z / Math.abs(manual.ball.vel.x);
    expect(ratio).toBeGreaterThan(0.6);
    const assisted = shoot('assisted', 1, 1).s;
    expect(assisted.ball.vel.z / Math.abs(assisted.ball.vel.x)).toBeLessThan(0.25);
  });

  it('semi: the stick can pull a shot further wide than assisted allows', () => {
    const widest = (assist: AssistLevel) => {
      let max = 0;
      for (let seed = 1; seed <= 12; seed++) {
        const { s } = shoot(assist, 1, 1, seed);
        max = Math.max(max, s.ball.vel.z / Math.abs(s.ball.vel.x));
      }
      return max;
    };
    expect(widest('semi')).toBeGreaterThan(widest('assisted'));
  });
});
