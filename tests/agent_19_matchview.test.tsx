// @vitest-environment jsdom
/**
 * Tester 19 — in-match screen (src/ui/MatchView.tsx) + StadiumRenderer/textures.
 * three's WebGLRenderer, the 2D canvas context, AudioContext and requestAnimationFrame
 * are stubbed. The engine is the real one; createMatchState is wrapped only to force a
 * fixed seed and to give the test a handle on the live MatchState.
 */
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import React from 'react';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';

// ---------- hoisted shared handles ----------
const h: any = ((globalThis as any).__agent19 ??= ({
  state: null as any,
  inputs: [] as any[],
  rendererInstances: [] as any[],
  failRenderer: false,
  audioSources: [] as any[],
}));

// ---------- three: fake WebGLRenderer ----------
vi.mock('three', async (orig) => {
  const actual: any = await orig();
  const h: any = ((globalThis as any).__agent19 ??= { state: null, inputs: [], rendererInstances: [], failRenderer: false, audioSources: [] });
  class FakeWebGLRenderer {
    domElement: HTMLCanvasElement;
    shadowMap = { enabled: false, type: 0 };
    toneMapping = 0;
    toneMappingExposure = 1;
    setSize = vi.fn();
    setPixelRatio = vi.fn();
    dispose = vi.fn();
    forceContextLoss = vi.fn();
    constructor() {
      if (h.failRenderer) throw new Error('WebGL not supported');
      this.domElement = document.createElement('canvas');
      (this as any)['ren' + 'der'] = vi.fn();
      h.rendererInstances.push(this);
    }
  }
  return { ...actual, WebGLRenderer: FakeWebGLRenderer };
});

// ---------- engine: deterministic seed + live state handle ----------
vi.mock('../src/game/engine', async (orig) => {
  const actual: any = await orig();
  const h: any = ((globalThis as any).__agent19 ??= { state: null, inputs: [], rendererInstances: [], failRenderer: false, audioSources: [] });
  return {
    ...actual,
    createMatchState: (home: any, away: any, settings: any, _seed: number, cb?: boolean) => {
      const s = actual.createMatchState(home, away, settings, 20260619, cb);
      h.state = s;
      return s;
    },
    stepMatch: (s: any, dt: number, inp: any) => {
      h.inputs.push(inp);
      return actual.stepMatch(s, dt, inp);
    },
  };
});

import * as THREE from 'three';
import { MatchView } from '../src/ui/MatchView';
import { StadiumRenderer } from '../src/render/StadiumRenderer';
import * as engine from '../src/game/engine';
import { cloneTeam, getTeamById } from '../src/data/teams';
import { getStadiumById } from '../src/data/stadiums';
import { DEFAULT_SETTINGS } from '../src/modes/storage';
import type { GameSettings, MatchSettings, MatchState } from '../src/game/types';

// ---------- canvas 2D + AudioContext + rAF stubs ----------
function fake2dContext(): any {
  const target: Record<string, unknown> = {};
  return new Proxy(target, {
    get(t, prop) {
      if (prop === 'measureText') return () => ({ width: 10 });
      if (prop === 'getImageData') return () => ({ data: new Uint8ClampedArray(4) });
      if (prop in t) return t[prop as string];
      return () => undefined;
    },
    set(t, prop, value) {
      t[prop as string] = value;
      return true;
    },
  });
}

function param() {
  return { value: 0, setTargetAtTime: vi.fn(), setValueAtTime: vi.fn(), exponentialRampToValueAtTime: vi.fn(), linearRampToValueAtTime: vi.fn() };
}
function node(extra: Record<string, unknown> = {}) {
  return { connect: vi.fn(), disconnect: vi.fn(), ...extra };
}
class FakeAudioContext {
  state = 'running';
  sampleRate = 200;
  currentTime = 0;
  destination = node();
  resume = vi.fn(() => Promise.resolve());
  close = vi.fn(() => Promise.resolve());
  createGain() { return node({ gain: param() }); }
  createBuffer(_c: number, len: number) { return { getChannelData: () => new Float32Array(len) }; }
  createBufferSource() {
    const src = node({ buffer: null, loop: false, start: vi.fn(), stop: vi.fn(), playbackRate: param() });
    h.audioSources.push(src);
    return src;
  }
  createBiquadFilter() { return node({ type: 'lowpass', frequency: param(), Q: param(), gain: param() }); }
  createOscillator() { return node({ type: 'sine', frequency: param(), detune: param(), start: vi.fn(), stop: vi.fn() }); }
  createDynamicsCompressor() { return node({ threshold: param(), ratio: param() }); }
  createStereoPanner() { return node({ pan: param() }); }
}

let rafQueue = new Map<number, FrameRequestCallback>();
let rafId = 0;
let frameNow = 0;

beforeAll(() => {
  (HTMLCanvasElement.prototype as any).getContext = function () { return fake2dContext(); };
  vi.stubGlobal('AudioContext', FakeAudioContext);
  (window as any).AudioContext = FakeAudioContext;
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafId += 1; rafQueue.set(rafId, cb); return rafId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { rafQueue.delete(id); });
});

beforeEach(() => {
  rafQueue = new Map();
  h.state = null;
  h.inputs = [];
  h.rendererInstances = [];
  h.failRenderer = false;
});

afterEach(() => {
  cleanup();
});

/** Run n animation frames, 50 ms apart (dt = 0.05 s after the loop's clamp). */
function runFrames(n: number) {
  for (let i = 0; i < n; i++) {
    act(() => {
      const cbs = [...rafQueue.values()];
      rafQueue.clear();
      frameNow = Math.max(frameNow + 50, performance.now() + 50);
      cbs.forEach((cb) => cb(frameNow));
    });
  }
}

function matchSettings(o: Partial<MatchSettings> = {}): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 2,
    timeOfDay: 'night',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: 'tele',
    extraTime: true,
    penalties: true,
    controlSide: 'spectate',
    ...o,
  };
}

function mount(o: { ms?: Partial<MatchSettings>; app?: Partial<GameSettings>; pens?: boolean } = {}) {
  const onExit = vi.fn();
  const onFinishMatch = vi.fn();
  const onToggleMute = vi.fn();
  frameNow = performance.now();
  const utils = render(
    <MatchView
      homeTeam={cloneTeam(getTeamById('arg'))}
      awayTeam={cloneTeam(getTeamById('fra'))}
      matchSettings={matchSettings(o.ms)}
      appSettings={{ ...DEFAULT_SETTINGS, ...o.app }}
      startInPenalties={o.pens}
      onExit={onExit}
      onFinishMatch={onFinishMatch}
      onToggleMute={onToggleMute}
    />,
  );
  // MatchView renders null on the first pass (state is created in an effect); the HUD appears
  // after the first HUD tick (~0.08 s of frames).
  runFrames(2);
  return { ...utils, onExit, onFinishMatch, onToggleMute, s: h.state as MatchState };
}

const clockText = () => screen.getByTestId('match-clock').textContent;
const scoreText = () => screen.getByTestId('score-display').textContent;
const key = (code: string, target: EventTarget = window) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keydown', { code, bubbles: true }));
  });
};
const keyUp = (code: string, target: EventTarget = window) => {
  act(() => {
    target.dispatchEvent(new KeyboardEvent('keyup', { code, bubbles: true }));
  });
};
const press = (code: string) => { key(code); keyUp(code); };

function forceFullTime(s: MatchState, home = 2, away = 1) {
  s.homeScore = home;
  s.awayScore = away;
  s.period = 2;
  s.phase = 'live';
  s.setPiece = null;
  s.clockSeconds = 99 * 60;
}

// =====================================================================
describe('MatchView — mount, HUD, game loop', () => {
  it('mounts and shows a 0–0 scorebug with both team names at 00:00', () => {
    const { s } = mount();
    expect(screen.getByTestId('match-view')).toBeTruthy();
    expect(scoreText()).toContain('0');
    expect(scoreText()).not.toMatch(/[1-9]/);
    expect(screen.getByTestId('scorebug').textContent).toContain(s.homeTeam.shortName);
    expect(screen.getByTestId('scorebug').textContent).toContain(s.awayTeam.shortName);
    expect(clockText()).toMatch(/^00:0\d$/);
  });

  it('BUG: the 3D StadiumRenderer is never created (mount div does not exist when the setup effect runs)', () => {
    const ctorSpy = vi.spyOn(StadiumRenderer.prototype as any, 'buildBall');
    const { container } = mount();
    runFrames(10);
    // the stadium canvas should be inside .webgl-mount and receive frames
    expect(ctorSpy).toHaveBeenCalled();
    expect(h.rendererInstances.length).toBe(1);
    expect(container.querySelector('.webgl-mount canvas')).toBeTruthy();
    expect(h.rendererInstances[0].render).toHaveBeenCalled();
    ctorSpy.mockRestore();
  });

  it('BUG: a failing WebGL renderer never shows the fallback toast (same root cause: renderer construction never attempted)', () => {
    h.failRenderer = true;
    const { s } = mount();
    runFrames(4);
    expect(screen.queryByText(/3D Renderer fallback active/)).toBeTruthy();
    const before = s.clockSeconds;
    runFrames(200);
    expect(s.clockSeconds).toBeGreaterThan(before);
  });

  it('game loop advances the match clock and the HUD clock', () => {
    const { s } = mount();
    const before = s.clockSeconds;
    runFrames(300);
    expect(s.clockSeconds).toBeGreaterThan(before);
    expect(clockText()).not.toBe('00:00');
    expect(Number.isFinite(s.ball.pos.x) && Number.isFinite(s.ball.pos.z)).toBe(true);
  });

  it('HUD score follows the engine score', () => {
    const { s } = mount();
    s.homeScore = 3;
    s.awayScore = 1;
    runFrames(3);
    expect(scoreText()).toMatch(/3.*1/);
  });

});

describe('MatchView — pause menu, keyboard shortcuts, camera', () => {
  it('pause button freezes the clock, shows the pause modal; Resume continues', () => {
    const { s } = mount();
    runFrames(200);
    fireEvent.click(document.getElementById('btn-pause-match')!);
    expect(screen.getByTestId('pause-modal')).toBeTruthy();
    const frozen = s.clockSeconds;
    runFrames(40);
    expect(s.clockSeconds).toBe(frozen);
    fireEvent.click(document.getElementById('btn-resume-match')!);
    expect(screen.queryByTestId('pause-modal')).toBeNull();
    runFrames(20);
    expect(s.clockSeconds).toBeGreaterThan(frozen);
  });

  it('P and Escape toggle pause from the keyboard', () => {
    mount();
    press('KeyP');
    expect(screen.queryByTestId('pause-modal')).toBeTruthy();
    press('Escape');
    expect(screen.queryByTestId('pause-modal')).toBeNull();
    press('Escape');
    expect(screen.queryByTestId('pause-modal')).toBeTruthy();
  });

  it('C cycles the camera tele → dynamic → pro → tactical → tele (button label + loop camera ref)', () => {
    mount();
    const btn = () => document.getElementById('btn-cycle-camera')!.textContent;
    expect(btn()).toContain('TELE');
    const seen: string[] = [];
    for (let i = 0; i < 4; i++) {
      press('KeyC');
      runFrames(1);
      seen.push((window as any).__FIFA_MATCH_DEBUG__.getState().camera);
    }
    expect(seen).toEqual(['dynamic', 'pro', 'tactical', 'tele']);
    expect(btn()).toContain('TELE');
    fireEvent.click(document.getElementById('btn-cycle-camera')!);
    expect(btn()).toContain('DYNAMIC');
  });

  it('pause key is ignored once the match is at full time', () => {
    const { s } = mount();
    forceFullTime(s);
    runFrames(3);
    expect(screen.getByTestId('post-match-modal')).toBeTruthy();
    press('KeyP');
    expect(screen.queryByTestId('pause-modal')).toBeNull();
    expect(screen.getByTestId('post-match-modal')).toBeTruthy();
  });

  it('Quit Match to Menu calls onExit', () => {
    const { onExit } = mount();
    press('KeyP');
    fireEvent.click(document.getElementById('btn-quit-match')!);
    expect(onExit).toHaveBeenCalledTimes(1);
  });

  it('mute chip calls onToggleMute', () => {
    const { onToggleMute } = mount();
    fireEvent.click(document.getElementById('btn-mute-match')!);
    expect(onToggleMute).toHaveBeenCalledTimes(1);
  });

  it('BUG: keys used while paused (Enter/Tab to work the menu) leak into play as a pass / player switch on resume', () => {
    mount();
    runFrames(5);
    press('KeyP');
    // keyboard navigation of the pause menu
    press('Tab');
    press('Enter');
    fireEvent.click(document.getElementById('btn-resume-match')!);
    h.inputs = [];
    runFrames(1);
    expect(h.inputs.length).toBeGreaterThan(0);
    expect(h.inputs[0].passJustPressed).toBe(false);
    expect(h.inputs[0].switchPlayerJustPressed).toBe(false);
  });

  it('BUG: Escape does not close the pause menu while a menu dropdown has focus', () => {
    mount();
    press('KeyP');
    fireEvent.click(screen.getByText('Live Tactics'));
    const select = document.querySelector('[data-testid="pause-modal"] select') as HTMLSelectElement;
    select.focus();
    key('Escape', select);
    keyUp('Escape', select);
    expect(screen.queryByTestId('pause-modal')).toBeNull();
  });
});

describe('MatchView — substitutions & tactics', () => {
  it('rejects a substitution without both selections', () => {
    mount();
    press('KeyP');
    fireEvent.click(screen.getByText(/^Substitutions/));
    fireEvent.click(screen.getByText(/Confirm Substitution/));
    expect(screen.getByText('Select both an on-pitch player and a bench substitute.')).toBeTruthy();
  });

  it('makes a substitution from the pause menu; renderer builds a rig for the new player', () => {
    const { s } = mount();
    press('KeyP');
    fireEvent.click(screen.getByText(/^Substitutions/));
    const [outSel, inSel] = Array.from(document.querySelectorAll('[data-testid="pause-modal"] select')) as HTMLSelectElement[];
    const outId = outSel.options[2].value;
    const inId = inSel.options[1].value;
    fireEvent.change(outSel, { target: { value: outId } });
    fireEvent.change(inSel, { target: { value: inId } });
    fireEvent.click(screen.getByText(/Confirm Substitution/));
    expect(screen.getByText('Substitution confirmed.')).toBeTruthy();
    expect(s.homeSubsUsed).toBe(1);
    expect(s.players.find((p) => p.id === outId)!.subbedOut).toBe(true);
    expect(screen.getByText(/^Substitutions \(1\//)).toBeTruthy();
    expect(s.homeBench.find((b) => b.id === inId)).toBeUndefined();
    fireEvent.click(document.getElementById('btn-resume-match')!);
    expect(() => runFrames(5)).not.toThrow();
    expect(s.players.filter((p) => p.team === 'home' && !p.subbedOut && !p.redCarded).length).toBe(11);
  });

  it('live tactics changes apply to the user team only', () => {
    const { s } = mount();
    press('KeyP');
    fireEvent.click(screen.getByText('Live Tactics'));
    const selects = Array.from(document.querySelectorAll('[data-testid="pause-modal"] select')) as HTMLSelectElement[];
    const awayBefore = { ...s.awayTactics };
    fireEvent.change(selects[1], { target: { value: 'high-press' } });
    expect(s.homeTactics.defensiveStyle).toBe('high-press');
    expect(s.awayTactics).toEqual(awayBefore);
  });

  it('half-time "Subs" button opens the substitutions tab', () => {
    const { s } = mount();
    s.phase = 'live';
    s.setPiece = null;
    s.clockSeconds = 50 * 60;
    runFrames(2);
    expect(screen.getByText('HALF TIME')).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /Subs/ }));
    expect(screen.getByTestId('pause-modal')).toBeTruthy();
    expect(screen.getByText(/Confirm Substitution/)).toBeTruthy();
  });
});

describe('MatchView — periods, skip, replay', () => {
  it('half time overlay → Start 2nd Half moves to period 2 at 45:00', () => {
    const { s } = mount();
    s.phase = 'live';
    s.setPiece = null;
    s.clockSeconds = 50 * 60;
    runFrames(2);
    expect(s.phase).toBe('halftime');
    fireEvent.click(document.getElementById('btn-start-second-half')!);
    expect(s.period).toBe(2);
    expect(clockText()).toBe('45:00');
  });

  it('Skip to End of Half ends the first half (no stoppage)', () => {
    const { s } = mount();
    runFrames(5);
    s.phase = 'live';
    s.setPiece = null;
    s.stoppageMinutes = 0;
    press('KeyP');
    fireEvent.click(screen.getByText(/Skip to End of Half/));
    runFrames(3);
    expect(s.phase).toBe('halftime');
  });

  it('BUG: Skip to End of Half does not end the half when stoppage time is more than 1 minute', () => {
    const { s } = mount();
    runFrames(5);
    s.phase = 'live';
    s.setPiece = null;
    s.stoppageMinutes = 2.5; // e.g. a few goals/fouls
    press('KeyP');
    fireEvent.click(screen.getByText(/Skip to End of Half/));
    runFrames(3);
    expect(s.phase).toBe('halftime');
  });

  it('BUG: Skip to End of Half during extra time rewinds the clock instead of ending the period', () => {
    const { s } = mount();
    runFrames(5);
    s.period = 3;
    s.phase = 'live';
    s.setPiece = null;
    s.stoppageMinutes = 0;
    s.clockSeconds = 97 * 60;
    press('KeyP');
    fireEvent.click(screen.getByText(/Skip to End of Half/));
    runFrames(3);
    expect(s.clockSeconds).toBeGreaterThanOrEqual(97 * 60);
    expect(s.period).toBe(4); // ET first half over → ET second half
  });

  it('pause-menu instant replay during live play returns to live play', () => {
    const { s } = mount({ ms: { controlSide: 'spectate' } });
    runFrames(300);
    expect(s.replayBuffer.length).toBeGreaterThanOrEqual(10);
    s.phase = 'live';
    s.setPiece = null;
    press('KeyP');
    fireEvent.click(screen.getByText(/Watch Instant Replay/));
    expect(s.phase).toBe('replay');
    fireEvent.click(document.getElementById('btn-skip-replay')!);
    expect(s.phase).toBe('live');
  });

  it('BUG: pause-menu instant replay during a corner turns the corner into a centre kick-off', () => {
    const { s } = mount({ ms: { controlSide: 'spectate' } });
    runFrames(300);
    expect(s.replayBuffer.length).toBeGreaterThanOrEqual(10);
    engine.triggerSetPiece(s, 'corner', 'home', { x: 50, y: 0, z: 30 });
    expect(s.phase).toBe('set-piece');
    press('KeyP');
    fireEvent.click(screen.getByText(/Watch Instant Replay/));
    expect(s.phase).toBe('replay');
    fireEvent.click(document.getElementById('btn-skip-replay')!);
    expect(s.phase).toBe('set-piece');
    expect(s.setPiece?.type).toBe('corner');
  });

  it('BUG: pause-menu instant replay during a penalty shootout abandons the shootout', () => {
    const { s } = mount({ ms: { controlSide: 'spectate' } });
    runFrames(300);
    expect(s.replayBuffer.length).toBeGreaterThanOrEqual(10);
    engine.startPenaltyShootout(s);
    runFrames(80); // AI takes at least one kick
    const kicks = s.penaltyShootout!.kicks.length;
    expect(kicks).toBeGreaterThan(0);
    press('KeyP');
    fireEvent.click(screen.getByText(/Watch Instant Replay/));
    if (s.phase === 'replay') fireEvent.click(document.getElementById('btn-skip-replay')!);
    expect(s.phase).toBe('penalty-shootout');
    expect(s.penaltyShootout!.kicks.length).toBe(kicks);
  });
});

describe('MatchView — full time & result callback', () => {
  it('full-time screen shows the result; Continue reports a summary matching the score', () => {
    const { s, onFinishMatch } = mount();
    forceFullTime(s, 2, 1);
    runFrames(3);
    expect(s.phase).toBe('fulltime');
    const modal = screen.getByTestId('post-match-modal');
    expect(modal.textContent).toContain('FULL TIME RESULT');
    expect(modal.textContent).toMatch(/2\s*–\s*1/);
    // the loop keeps running at FT without re-firing anything
    runFrames(30);
    expect(onFinishMatch).not.toHaveBeenCalled();
    fireEvent.click(document.getElementById('btn-finish-match')!);
    expect(onFinishMatch).toHaveBeenCalledTimes(1);
    const summary = onFinishMatch.mock.calls[0][0];
    expect(summary.homeScore).toBe(2);
    expect(summary.awayScore).toBe(1);
    expect(summary.homeTeamId).toBe('arg');
    expect(summary.awayTeamId).toBe('fra');
  });

  it('BUG: Continue clicked twice reports the result twice (no once-only guard)', () => {
    const { s, onFinishMatch } = mount();
    forceFullTime(s);
    runFrames(3);
    const btn = document.getElementById('btn-finish-match')!;
    fireEvent.click(btn);
    fireEvent.click(btn);
    expect(onFinishMatch).toHaveBeenCalledTimes(1);
  });

  it('regression: leaving the full-time screen via "Main Menu" throws away the completed result', () => {
    const { s, onFinishMatch, onExit } = mount();
    forceFullTime(s, 0, 3);
    runFrames(3);
    fireEvent.click(screen.getByRole('button', { name: 'Main Menu' }));
    // Agreed interface (FIX_BRIEF): "Main Menu" reports the result via onFinishMatch instead of onExit;
    // App's handleFinishMatch then navigates away.
    expect(onExit).not.toHaveBeenCalled();
    expect(onFinishMatch).toHaveBeenCalledTimes(1);
  });

  it('penalty shootout UI: PEN clock, shot via Space, completes to a full-time screen with pen score', () => {
    const { s, onFinishMatch } = mount({ pens: true });
    expect(clockText()).toBe('PEN');
    expect(screen.getByText(/PENALTY SHOOTOUT ·/)).toBeTruthy();
    let guard = 0;
    while (s.phase !== 'fulltime' && guard < 120) {
      guard++;
      const pen = s.penaltyShootout!;
      if (pen.phase === 'aiming' && pen.turn === 'home') {
        press('Space');
      }
      runFrames(10);
    }
    expect(s.phase).toBe('fulltime');
    const pen = s.penaltyShootout!;
    expect(pen.winner === 'home' || pen.winner === 'away').toBe(true);
    expect(screen.getByTestId('post-match-modal').textContent).toContain(`Penalties: ${pen.homeScore} – ${pen.awayScore}`);
    fireEvent.click(document.getElementById('btn-finish-match')!);
    const summary = onFinishMatch.mock.calls[0][0];
    expect(summary.homePenScore).toBe(pen.homeScore);
    expect(summary.awayPenScore).toBe(pen.awayScore);
  });

  it('long run: a full spectated match plays through half time to full time with finite state', () => {
    const { s, onFinishMatch } = mount({ ms: { controlSide: 'spectate', halfLengthMinutes: 0.34, extraTime: false, penalties: false } });
    let frames = 0;
    while (s.phase !== 'fulltime' && frames < 4000) {
      runFrames(20);
      frames += 20;
      if (s.phase === 'halftime') fireEvent.click(document.getElementById('btn-start-second-half')!);
      for (const p of s.players) {
        if (!Number.isFinite(p.pos.x) || !Number.isFinite(p.pos.z)) throw new Error(`NaN player ${p.id}`);
      }
      if (!Number.isFinite(s.ball.pos.x) || !Number.isFinite(s.ball.pos.y)) throw new Error('NaN ball');
    }
    expect(s.phase).toBe('fulltime');
    expect(s.period).toBe(2);
    fireEvent.click(document.getElementById('btn-finish-match')!);
    expect(onFinishMatch).toHaveBeenCalledTimes(1);
    expect(onFinishMatch.mock.calls[0][0].homeScore).toBe(s.homeScore);
  }, 25000);
});

describe('MatchView — unmount cleanup', () => {
  it('cancels the animation loop, removes listeners, disposes the renderer and the debug hook', () => {
    const removeSpy = vi.spyOn(window, 'removeEventListener');
    const { unmount, s, onExit } = mount();
    runFrames(200);
    expect((window as any).__FIFA_MATCH_DEBUG__).toBeTruthy();
    unmount();
    expect(rafQueue.size).toBe(0);
    const removed = removeSpy.mock.calls.map((c) => c[0]);
    expect(removed).toEqual(expect.arrayContaining(['resize', 'keydown', 'keyup', 'blur']));
    expect((window as any).__FIFA_MATCH_DEBUG__).toBeUndefined();
    // keys after unmount do nothing
    const clock = s.clockSeconds;
    press('KeyP');
    runFrames(5);
    expect(s.clockSeconds).toBe(clock);
    expect(onExit).not.toHaveBeenCalled();
    removeSpy.mockRestore();
  });

  it('BUG: crowd ambience keeps looping after the match screen is unmounted', () => {
    // Only the sources this mount creates (earlier tests' sources share the same list).
    const first = h.audioSources.length;
    const { unmount } = mount();
    runFrames(2);
    const crowd = h.audioSources.slice(first).filter((src: any) => src.loop);
    expect(crowd.length).toBeGreaterThan(0);
    unmount();
    const stillRunning = crowd.filter((src) => src.stop.mock.calls.length === 0 && src.disconnect.mock.calls.length === 0);
    expect(stillRunning.length).toBe(0);
  });
});

// =====================================================================
describe('StadiumRenderer / textures (direct)', () => {
  function makeState(o: Partial<MatchSettings> = {}): MatchState {
    return engine.createMatchState(cloneTeam(getTeamById('arg')), cloneTeam(getTeamById('fra')), matchSettings(o), 7);
  }
  function makeRenderer(weather: 'clear' | 'rain' | 'snow' = 'clear', quality: 'low' | 'medium' | 'high' = 'high') {
    const el = document.createElement('div');
    document.body.appendChild(el);
    return { el, r: new StadiumRenderer(el, getStadiumById('metlife'), 'night', weather as any, quality as any) };
  }
  const cam = (r: StadiumRenderer) => (r as any).camera as THREE.PerspectiveCamera;

  it('every camera mode yields a finite camera over many frames (incl. replay and shootout)', () => {
    const s = makeState({ controlSide: 'spectate' });
    const { r } = makeRenderer('rain', 'low');
    for (const mode of ['tele', 'dynamic', 'pro', 'tactical'] as const) {
      for (let i = 0; i < 60; i++) {
        engine.stepMatch(s, 0.05);
        r.syncAndRender(s, mode, 0.05);
      }
      const p = cam(r).position;
      expect([p.x, p.y, p.z].every(Number.isFinite)).toBe(true);
      expect(p.y).toBeGreaterThan(0);
    }
    engine.startInstantReplay(s, 'live');
    expect(s.phase).toBe('replay');
    for (let i = 0; i < 30; i++) r.syncAndRender(s, 'tele', 0.05);
    engine.startPenaltyShootout(s);
    for (let i = 0; i < 30; i++) r.syncAndRender(s, 'tele', 0.05);
    const p = cam(r).position;
    expect([p.x, p.y, p.z].every(Number.isFinite)).toBe(true);
  });

  it('weather particles stay inside the stadium volume over a long run', () => {
    const s = makeState();
    const { r } = makeRenderer('snow');
    for (let i = 0; i < 2000; i++) r.syncAndRender(s, 'tele', 0.05);
    const arr = ((r as any).weatherPoints as THREE.Points).geometry.getAttribute('position').array as Float32Array;
    let maxAbsY = 0;
    for (let i = 0; i < arr.length; i += 3) maxAbsY = Math.max(maxAbsY, Math.abs(arr[i + 1]));
    expect(maxAbsY).toBeLessThanOrEqual(36);
    expect(Array.from(arr).every(Number.isFinite)).toBe(true);
  });

  it('a substitute gets a visible rig; subbed-off player is hidden', () => {
    const s = makeState({ controlSide: 'home' });
    const { r } = makeRenderer();
    r.syncAndRender(s, 'tele', 0.05);
    const out = s.players.find((p) => p.team === 'home' && p.assignedPosition !== 'GK')!;
    const res = engine.substitutePlayer(s, 'home', out.id, s.homeBench[0].id);
    expect(res.ok).toBe(true);
    r.syncAndRender(s, 'tele', 0.05);
    const rigs = (r as any).playerRigs as Map<string, any>;
    expect(rigs.get(out.id).root.visible).toBe(false);
    const sub = s.players[s.players.length - 1];
    expect(rigs.get(sub.id).root.visible).toBe(true);
  });

  it('resize and syncAndRender after dispose are safe no-ops', () => {
    const s = makeState();
    const { r } = makeRenderer();
    r.dispose();
    const gl = h.rendererInstances[h.rendererInstances.length - 1];
    const renders = gl.render.mock.calls.length;
    const sizes = gl.setSize.mock.calls.length;
    expect(() => r.syncAndRender(s, 'tele', 0.05)).not.toThrow();
    expect(() => r.resize()).not.toThrow();
    expect(gl.render.mock.calls.length).toBe(renders);
    expect(gl.setSize.mock.calls.length).toBe(sizes);
  });

  it('resize updates the camera aspect from the container size', () => {
    const { el, r } = makeRenderer();
    Object.defineProperty(el, 'clientWidth', { value: 1000, configurable: true });
    Object.defineProperty(el, 'clientHeight', { value: 500, configurable: true });
    r.resize();
    expect(cam(r).aspect).toBeCloseTo(2, 5);
  });

  it('BUG: dispose() does not release the CanvasTextures (pitch, crowd, ad boards, nets, ball)', () => {
    const { r } = makeRenderer();
    const textures = new Set<THREE.Texture>();
    ((r as any).scene as THREE.Scene).traverse((o: any) => {
      const mats = o.material ? (Array.isArray(o.material) ? o.material : [o.material]) : [];
      for (const m of mats) for (const k of ['map', 'emissiveMap']) if (m[k]) textures.add(m[k]);
    });
    expect(textures.size).toBeGreaterThanOrEqual(5);
    const spies = [...textures].map((t) => vi.spyOn(t, 'dispose'));
    r.dispose();
    const undisposed = spies.filter((sp) => sp.mock.calls.length === 0).length;
    expect(undisposed).toBe(0);
  });

  it('BUG: "pro" camera ignores which team the user controls (away user is filmed from the wrong end)', () => {
    const s = makeState({ controlSide: 'away' });
    const { r } = makeRenderer();
    s.ball.pos = { x: 0, y: 0.11, z: 0 };
    for (let i = 0; i < 200; i++) r.syncAndRender(s, 'pro', 0.05);
    const awayDir = engine.getAttackDir(s, 'away');
    // camera should sit behind the ball relative to the user's attacking direction
    expect(Math.sign(cam(r).position.x)).toBe(-awayDir);
  });
});
