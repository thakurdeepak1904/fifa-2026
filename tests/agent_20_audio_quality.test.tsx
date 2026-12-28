// @vitest-environment jsdom
/**
 * Tester 20 — src/audio/soundEngine.ts + whole-codebase quality review
 * (React hook misuse, unhandled promise rejections, Electron file:// asset paths, build / tsc).
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { App } from '../src/App';
import { soundEngine as appSoundEngine } from '../src/audio/soundEngine';
import { SkillGamesScreen } from '../src/ui/SkillGamesScreen';
import { clearSaveData, createDefaultSave, loadSaveData, persistSaveData } from '../src/modes/storage';

// ---------------------------------------------------------------------------
// Mocks: three.js stadium renderer (no WebGL in jsdom) and an optional MatchView capture.
// ---------------------------------------------------------------------------
vi.mock('../src/render/StadiumRenderer', () => ({
  StadiumRenderer: class {
    resize() {}
    syncAndRender() {}
    dispose() {}
  },
}));

const matchViewProps: Array<Record<string, unknown>> = [];
const mvMode = { real: false };
vi.mock('../src/ui/MatchView', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../src/ui/MatchView')>();
  const Wrapped: React.FC<Record<string, unknown>> = (props) => {
    matchViewProps.push(props);
    if (mvMode.real) return React.createElement(actual.MatchView as unknown as React.FC<Record<string, unknown>>, props);
    return React.createElement('div', { 'data-testid': 'match-view-stub' }, 'match');
  };
  return { MatchView: Wrapped };
});

// ---------------------------------------------------------------------------
// Fake Web Audio API
// ---------------------------------------------------------------------------
type Call = [string, ...unknown[]];
class FakeParam {
  value = 1;
  calls: Call[] = [];
  setTargetAtTime(v: number, t: number, c: number) { this.calls.push(['setTargetAtTime', v, t, c]); this.value = v; return this; }
  setValueAtTime(v: number, t: number) { this.calls.push(['setValueAtTime', v, t]); return this; }
  linearRampToValueAtTime(v: number, t: number) { this.calls.push(['linear', v, t]); return this; }
  exponentialRampToValueAtTime(v: number, t: number) {
    if (v <= 0) throw new RangeError('exponential ramp to non-positive value');
    this.calls.push(['exp', v, t]); return this;
  }
  cancelScheduledValues() { return this; }
  lastTarget(): number | undefined {
    const c = [...this.calls].reverse().find((x) => x[0] === 'setTargetAtTime');
    return c ? (c[1] as number) : undefined;
  }
}
class FakeNode {
  kind: string;
  ctx: FakeAudioContext;
  connections: unknown[] = [];
  disconnected = false;
  constructor(kind: string, ctx: FakeAudioContext) { this.kind = kind; this.ctx = ctx; ctx.nodes.push(this); }
  connect(dest: unknown) { this.connections.push(dest); return dest; }
  disconnect() { this.disconnected = true; this.connections = []; }
}
class FakeGain extends FakeNode { gain = new FakeParam(); constructor(c: FakeAudioContext) { super('gain', c); } }
class FakeFilter extends FakeNode { type = 'lowpass'; frequency = new FakeParam(); Q = new FakeParam(); constructor(c: FakeAudioContext) { super('filter', c); } }
class FakeScheduled extends FakeNode {
  started = false;
  stopped = false;
  stopAt: number | null = null;
  start() { this.started = true; }
  stop(t?: number) { this.stopped = true; this.stopAt = t ?? 0; }
}
class FakeOsc extends FakeScheduled { type = 'sine'; frequency = new FakeParam(); constructor(c: FakeAudioContext) { super('osc', c); } }
class FakeSource extends FakeScheduled {
  buffer: { length: number } | null = null;
  loop = false;
  constructor(c: FakeAudioContext) { super('source', c); }
}

const audioLog = { contexts: [] as FakeAudioContext[], failCreateGainOnce: false, failNodes: false, initialState: 'running' as string };

class FakeAudioContext {
  state: string = audioLog.initialState;
  currentTime = 0;
  sampleRate = 4000;
  destination = { kind: 'destination' };
  nodes: FakeNode[] = [];
  resumeCalls = 0;
  closed = false;
  constructor() { audioLog.contexts.push(this); }
  resume() { this.resumeCalls++; this.state = 'running'; return Promise.resolve(); }
  close() { this.closed = true; this.state = 'closed'; return Promise.resolve(); }
  createGain() {
    if (audioLog.failCreateGainOnce) { audioLog.failCreateGainOnce = false; throw new Error('createGain failed'); }
    return new FakeGain(this);
  }
  createOscillator() { if (audioLog.failNodes) throw new Error('NotSupportedError'); return new FakeOsc(this); }
  createBufferSource() { if (audioLog.failNodes) throw new Error('NotSupportedError'); return new FakeSource(this); }
  createBiquadFilter() { if (audioLog.failNodes) throw new Error('NotSupportedError'); return new FakeFilter(this); }
  createBuffer(_ch: number, len: number) {
    if (audioLog.failNodes) throw new Error('NotSupportedError');
    const data = new Float32Array(len);
    return { length: len, getChannelData: () => data };
  }
}

function installAudio() {
  (window as unknown as { AudioContext: unknown }).AudioContext = FakeAudioContext;
}
function removeAudio() {
  delete (window as unknown as { AudioContext?: unknown }).AudioContext;
  delete (window as unknown as { webkitAudioContext?: unknown }).webkitAudioContext;
}

async function freshEngine() {
  vi.resetModules();
  const mod = await import('../src/audio/soundEngine');
  return mod.soundEngine;
}

const SETTINGS = {
  masterVolume: 80, crowdVolume: 65, sfxVolume: 85, muted: false,
  defaultDifficulty: 'professional', defaultHalfLength: 2, defaultCamera: 'tele',
  controlScheme: 'wasd', assistLevel: 'assisted', graphicsQuality: 'high',
  showRadar: true, showControlsHint: true, showCommentary: true, colorblindSafeKits: false,
} as const;

const ALL_EVENTS = ['kick', 'pass', 'whistle-short', 'whistle-long', 'whistle-goal', 'post-hit', 'goal-roar', 'crowd-ooh', 'net-swish', 'tackle', 'save', 'card'] as const;

beforeEach(() => {
  audioLog.contexts = [];
  audioLog.failCreateGainOnce = false;
  audioLog.failNodes = false;
  audioLog.initialState = 'running';
  matchViewProps.length = 0;
  mvMode.real = false;
});
afterEach(() => {
  cleanup();
  removeAudio();
  delete (window as unknown as { fifaDesktop?: unknown }).fifaDesktop;
  window.localStorage.clear();
  vi.useRealTimers();
  vi.restoreAllMocks();
});

// ===========================================================================
// 1. soundEngine
// ===========================================================================
describe('soundEngine: environments without / with broken Web Audio', () => {
  it('every public method is a silent no-op when AudioContext does not exist', async () => {
    removeAudio();
    const se = await freshEngine();
    expect(() => {
      se.applySettings({ ...SETTINGS });
      se.init();
      se.startCrowdAmbience();
      se.playEvents([{ type: 'kick', intensity: 1 } as never]);
      se.playUiClick();
      se.playTrophyFanfare();
    }).not.toThrow();
  });

  it('a throwing AudioContext constructor is swallowed', async () => {
    (window as unknown as { AudioContext: unknown }).AudioContext = class { constructor() { throw new Error('no device'); } };
    const se = await freshEngine();
    expect(() => { se.init(); se.playUiClick(); se.playEvents([{ type: 'goal-roar', intensity: 1 } as never]); se.startCrowdAmbience(); }).not.toThrow();
  });

  it('BUG: playUiClick must not throw when node creation fails (it runs before navigation in App.go / handleStartKickOff)', async () => {
    installAudio();
    const se = await freshEngine();
    se.init();
    audioLog.failNodes = true;
    expect(() => se.playUiClick()).not.toThrow();
  });

  it('BUG: playTrophyFanfare must not throw when node creation fails', async () => {
    installAudio();
    const se = await freshEngine();
    se.init();
    audioLog.failNodes = true;
    expect(() => se.playTrophyFanfare()).not.toThrow();
  });

  it('BUG: a partially failed init must not leave orphaned AudioContexts open (browsers cap live contexts)', async () => {
    installAudio();
    const se = await freshEngine();
    audioLog.failCreateGainOnce = true;
    se.init(); // context constructed, createGain throws -> caught
    se.init(); // retried
    const open = audioLog.contexts.filter((c) => !c.closed);
    expect(open.length).toBeLessThanOrEqual(1);
  });
});

describe('soundEngine: context lifecycle and settings', () => {
  it('creates exactly one AudioContext no matter how often it is used', async () => {
    installAudio();
    const se = await freshEngine();
    for (let i = 0; i < 50; i++) {
      se.init();
      se.playUiClick();
      se.playEvents([{ type: 'kick', intensity: 0.5 } as never]);
    }
    expect(audioLog.contexts.length).toBe(1);
  });

  it('resumes a suspended context on the next user-triggered call', async () => {
    audioLog.initialState = 'suspended';
    installAudio();
    const se = await freshEngine();
    se.init();
    se.playUiClick();
    expect(audioLog.contexts[0].resumeCalls).toBeGreaterThanOrEqual(1);
    expect(audioLog.contexts[0].state).toBe('running');
  });

  it('settings applied before the context exists are honoured once it is created', async () => {
    installAudio();
    const se = await freshEngine();
    se.applySettings({ ...SETTINGS, masterVolume: 50 });
    se.init();
    const ctx = audioLog.contexts[0];
    const master = ctx.nodes.find((n) => n.kind === 'gain' && n.connections.includes(ctx.destination)) as FakeGain;
    expect(master.gain.lastTarget()).toBeCloseTo(0.5);
  });

  it('volumes are clamped to [0,1] and mute drives master gain to 0, unmute restores it', async () => {
    installAudio();
    const se = await freshEngine();
    se.init();
    const ctx = audioLog.contexts[0];
    const master = ctx.nodes.find((n) => n.kind === 'gain' && n.connections.includes(ctx.destination)) as FakeGain;
    se.applySettings({ ...SETTINGS, masterVolume: 250 });
    expect(master.gain.lastTarget()).toBe(1);
    se.applySettings({ ...SETTINGS, masterVolume: -20 });
    expect(master.gain.lastTarget()).toBe(0);
    se.applySettings({ ...SETTINGS, muted: true });
    expect(master.gain.lastTarget()).toBe(0);
    se.applySettings({ ...SETTINGS, muted: false, masterVolume: 80 });
    expect(master.gain.lastTarget()).toBeCloseTo(0.8);
  });

  it('muted: no SFX nodes are created for match events, UI clicks or fanfare', async () => {
    installAudio();
    const se = await freshEngine();
    se.applySettings({ ...SETTINGS, muted: true });
    se.init();
    const before = audioLog.contexts[0].nodes.length;
    se.playEvents(ALL_EVENTS.map((t) => ({ type: t, intensity: 1 })) as never);
    se.playUiClick();
    se.playTrophyFanfare();
    expect(audioLog.contexts[0].nodes.length).toBe(before);
  });

  it('crowd loop starts once (idempotent) and routes through the crowd gain', async () => {
    installAudio();
    const se = await freshEngine();
    se.applySettings({ ...SETTINGS });
    for (let i = 0; i < 5; i++) se.startCrowdAmbience();
    const loops = audioLog.contexts[0].nodes.filter((n) => n.kind === 'source' && (n as FakeSource).loop) as FakeSource[];
    expect(loops.length).toBe(1);
    expect(loops[0].started).toBe(true);
  });

  it('every event type plays without throwing, and all oscillators / one-shot sources end (no runaway nodes)', async () => {
    installAudio();
    const se = await freshEngine();
    se.applySettings({ ...SETTINGS });
    for (let i = 0; i < 20; i++) {
      se.playEvents(ALL_EVENTS.map((t) => ({ type: t, intensity: Math.random() * 2 })) as never);
    }
    se.playUiClick();
    se.playTrophyFanfare();
    const ctx = audioLog.contexts[0];
    const oscs = ctx.nodes.filter((n) => n.kind === 'osc') as FakeOsc[];
    const sources = ctx.nodes.filter((n) => n.kind === 'source') as FakeSource[];
    expect(oscs.length).toBeGreaterThan(0);
    expect(oscs.every((o) => o.started && o.stopped)).toBe(true);
    // one-shot noise sources must not loop (they end with their buffer)
    expect(sources.every((s) => s.started && !s.loop)).toBe(true);
    // intensity is clamped: no gain scheduled above 1
    const gains = ctx.nodes.filter((n) => n.kind === 'gain') as FakeGain[];
    for (const g of gains) for (const c of g.gain.calls) expect(Math.abs(c[1] as number)).toBeLessThanOrEqual(1);
  });
});

// ===========================================================================
// 2. Whole-app integration: crowd lifecycle, menu actions (stale closure)
// ===========================================================================
type MenuCb = (a: string) => void;
function installDesktop(saved: unknown) {
  const listeners: MenuCb[] = [];
  const writes: unknown[] = [];
  (window as unknown as { fifaDesktop: unknown }).fifaDesktop = {
    isDesktop: true,
    loadSave: vi.fn(async () => saved),
    writeSave: vi.fn(async (d: unknown) => { writes.push(d); return { ok: true }; }),
    clearSave: vi.fn(async () => ({ ok: true })),
    getSavePath: vi.fn(async () => '/tmp/save.json'),
    getAppInfo: vi.fn(async () => ({})),
    toggleFullscreen: vi.fn(async () => false),
    quit: vi.fn(async () => undefined),
    onMenuAction: (cb: MenuCb) => { listeners.push(cb); return () => { const i = listeners.indexOf(cb); if (i >= 0) listeners.splice(i, 1); }; },
  };
  return { fire: (a: string) => listeners.forEach((l) => l(a)), writes, listeners };
}

async function settle(ms = 150) {
  await act(async () => { await new Promise((r) => setTimeout(r, ms)); });
}

function resetAppSoundEngine() {
  const se = appSoundEngine as unknown as Record<string, unknown>;
  se.ctx = null; se.masterGain = null; se.crowdGain = null; se.sfxGain = null; se.crowdRunning = false; se.settings = null;
}

async function renderApp() {
  resetAppSoundEngine();
  let utils!: ReturnType<typeof render>;
  await act(async () => {
    utils = render(React.createElement(React.StrictMode, null, React.createElement(App)));
  });
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  return utils;
}

describe('App: Electron menu actions', () => {
  it('menu "settings" navigates and "mute" toggles the persisted mute flag', async () => {
    const d = installDesktop({ settings: { ...SETTINGS } });
    await renderApp();
    await act(async () => { d.fire('settings'); });
    expect(screen.getByText(/Settings, Audio & Saves/)).toBeTruthy();
    await act(async () => { d.fire('mute'); });
    const last = d.writes[d.writes.length - 1] as { settings: { muted: boolean } };
    expect(last.settings.muted).toBe(true);
  });

  it('BUG: menu "Penalty Shootout" uses the loaded save\'s default difficulty, not the pre-load default (stale `save` closure)', async () => {
    const d = installDesktop({ settings: { ...SETTINGS, defaultDifficulty: 'legendary' } });
    await renderApp();
    // sanity: the loaded save really is in state
    await act(async () => { fireEvent.click(document.getElementById('cta-quick-match')!); });
    if (mvMode.real) await settle();
    expect((matchViewProps[matchViewProps.length - 1].matchSettings as { difficulty: string }).difficulty).toBe('legendary');
    await act(async () => { d.fire('home'); });
    matchViewProps.length = 0;
    await act(async () => { d.fire('penalties'); });
    const props = matchViewProps[matchViewProps.length - 1];
    expect(props.startInPenalties).toBe(true);
    expect((props.matchSettings as { difficulty: string }).difficulty).toBe('legendary');
  });

  it('keyboard P pauses a live match (control for the menu test below)', async () => {
    installAudio();
    installDesktop({ settings: { ...SETTINGS } });
    mvMode.real = true;
    await renderApp();
    await act(async () => { fireEvent.click(document.getElementById('cta-quick-match')!); });
    if (mvMode.real) await settle();
    expect(screen.getByTestId('match-view')).toBeTruthy();
    await act(async () => { fireEvent.keyDown(window, { code: 'KeyP', key: 'p' }); });
    expect(screen.getByText('Match Paused')).toBeTruthy();
  });

  it('BUG: "Game > Pause / Resume" and "View > Cycle Camera" menu items do something in a match (App ignores "pause"/"camera")', async () => {
    installAudio();
    const d = installDesktop({ settings: { ...SETTINGS } });
    mvMode.real = true;
    await renderApp();
    await act(async () => { fireEvent.click(document.getElementById('cta-quick-match')!); });
    if (mvMode.real) await settle();
    await act(async () => { d.fire('pause'); });
    expect(screen.queryByText('Match Paused')).not.toBeNull();
  });
});

describe('App: menu "Penalty Shootout" while a match is already running', () => {
  it('BUG: the shootout actually starts (MatchView must remount for the new activeMatch; it is reused and keeps the old match)', async () => {
    installAudio();
    const d = installDesktop({ settings: { ...SETTINGS } });
    mvMode.real = true;
    await renderApp();
    await act(async () => { fireEvent.click(document.getElementById('cta-quick-match')!); });
    await settle();
    const dbg = () => (window as unknown as { __FIFA_MATCH_DEBUG__?: { getState: () => { phase: string; penaltyShootout: unknown } } }).__FIFA_MATCH_DEBUG__!.getState();
    expect(dbg().penaltyShootout).toBeNull();
    await act(async () => { d.fire('penalties'); });
    await settle();
    const last = matchViewProps[matchViewProps.length - 1];
    expect(last.startInPenalties).toBe(true); // App believes a shootout is on screen...
    expect(dbg().phase).toBe('penalty-shootout'); // ...but the engine state must agree
  });
});

describe('App + MatchView: crowd ambience lifecycle', () => {
  it('starting a match leaves exactly one running looping crowd source', async () => {
    installAudio();
    installDesktop({ settings: { ...SETTINGS } });
    mvMode.real = true;
    await renderApp();
    await act(async () => { fireEvent.click(document.getElementById('cta-quick-match')!); });
    if (mvMode.real) await settle();
    const ctx = audioLog.contexts[0];
    // StrictMode mounts, unmounts (stopping the crowd) and remounts MatchView in dev, so count
    // only loops that are still running.
    const loops = ctx.nodes.filter((n) => n.kind === 'source' && (n as FakeSource).loop && !(n as FakeSource).stopped && !(n as FakeSource).disconnected) as FakeSource[];
    expect(loops.length).toBe(1);
    expect(loops[0].started).toBe(true);
  });

  it('BUG: leaving the match (Main Menu) stops the stadium crowd loop instead of playing it in the menus forever', async () => {
    installAudio();
    const d = installDesktop({ settings: { ...SETTINGS } });
    mvMode.real = true;
    await renderApp();
    await act(async () => { fireEvent.click(document.getElementById('cta-quick-match')!); });
    if (mvMode.real) await settle();
    await act(async () => { d.fire('home'); });
    expect(screen.queryByTestId('match-view')).toBeNull();
    const ctx = audioLog.contexts[0];
    // the last loop created is the live one (StrictMode already stopped the first mount's loop)
    const loop = ctx.nodes.filter((n) => n.kind === 'source' && (n as FakeSource).loop).pop() as FakeSource;
    const crowdGain = ctx.nodes.find((n) => n.kind === 'gain' && loop && (ctx.nodes.find((f) => f.kind === 'filter' && loop.connections.includes(f)) as FakeNode)?.connections.includes(n)) as FakeGain | undefined;
    const silenced = loop.stopped || loop.disconnected || (crowdGain?.gain.lastTarget() ?? 1) === 0;
    expect(silenced).toBe(true);
  });
});

// ===========================================================================
// 3. Hook misuse in SkillGamesScreen (side effect inside a state updater)
// ===========================================================================
describe('SkillGamesScreen drill timer', () => {
  function stubCanvas() {
    const noop = () => undefined;
    const ctx2d = new Proxy({}, { get: (_t, k) => (k === 'measureText' ? () => ({ width: 10 }) : k === 'createLinearGradient' || k === 'createRadialGradient' ? () => ({ addColorStop: noop }) : noop), set: () => true });
    vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockImplementation(() => ctx2d as never);
  }

  it('finishing a 30 s drill reports the high score once (production render) without setState-in-render warnings', async () => {
    stubCanvas();
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    const errors: string[] = [];
    vi.spyOn(console, 'error').mockImplementation((...a: unknown[]) => { errors.push(a.map(String).join(' ')); });
    const reports: number[] = [];
    // Parent that, like App, stores the score in its own state from the callback.
    const Parent: React.FC = () => {
      const [best, setBest] = React.useState(0);
      return React.createElement(SkillGamesScreen, {
        highScores: { shooting: best, freekick: 0, rondo: 0 },
        onUpdateHighScore: (_m, sc) => { reports.push(sc); setBest((b) => Math.max(b, sc)); },
      });
    };
    render(React.createElement(Parent));
    await act(async () => { fireEvent.click(screen.getByText('Targets')); });
    for (let i = 0; i < 32; i++) {
      await act(async () => { vi.advanceTimersByTime(1000); });
    }
    expect(screen.getByText(/Drill Complete/)).toBeTruthy();
    const badSetState = errors.filter((e) => e.includes('Cannot update a component'));
    expect(badSetState).toEqual([]);
    expect(reports.length).toBe(1);
  });
});

// ===========================================================================
// 4. Unhandled promise rejections in save I/O
// ===========================================================================
describe('storage promises never reject (callers use `void`)', () => {
  it('BUG: persistSaveData resolves {ok:false} when the desktop IPC write rejects', async () => {
    const d = installDesktop(null);
    (window.fifaDesktop as unknown as { writeSave: unknown }).writeSave = vi.fn(() => Promise.reject(new Error('IPC channel closed')));
    void d;
    await expect(persistSaveData(createDefaultSave())).resolves.toMatchObject({ ok: false });
  });

  it('BUG: clearSaveData resolves when the desktop IPC clear rejects', async () => {
    installDesktop(null);
    (window.fifaDesktop as unknown as { clearSave: unknown }).clearSave = vi.fn(() => Promise.reject(new Error('IPC channel closed')));
    await expect(clearSaveData()).resolves.toBeUndefined();
  });

  it('loadSaveData falls back to defaults when the desktop IPC load rejects', async () => {
    installDesktop(null);
    (window.fifaDesktop as unknown as { loadSave: unknown }).loadSave = vi.fn(() => Promise.reject(new Error('boom')));
    const s = await loadSaveData();
    expect(s.settings.masterVolume).toBe(80);
  });
});

// ===========================================================================
// 5. Static checks: tsc and production build for Electron file://
// ===========================================================================
const ROOT = path.resolve(__dirname, '..');

describe('build quality', () => {
  // `tsc --noEmit` was run manually: exit 0, no diagnostics (omitted here to keep the file < 30 s).
  it('production build uses only relative URLs (works under Electron loadFile / file://) and ships the public images', () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent20-build-'));
    execFileSync(path.join(ROOT, 'node_modules/.bin/vite'), ['build', '--outDir', outDir, '--emptyOutDir', '--logLevel', 'error'], { cwd: ROOT, encoding: 'utf8' });
    const html = fs.readFileSync(path.join(outDir, 'index.html'), 'utf8');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) expect(r.startsWith('./')).toBe(true);
    const assets = fs.readdirSync(path.join(outDir, 'assets'));
    const css = fs.readFileSync(path.join(outDir, 'assets', assets.find((a) => a.endsWith('.css'))!), 'utf8');
    for (const m of css.matchAll(/url\(([^)]+)\)/g)) expect(/^['"]?(\.\/|data:)/.test(m[1])).toBe(true);
    // images referenced from TSX as ./assets/<name>.jpg must exist next to index.html
    for (const img of ['hero_stadium.jpg', 'cup_trophy.jpg', 'manager_tunnel.jpg']) expect(assets).toContain(img);
    const js = fs.readFileSync(path.join(outDir, 'assets', assets.find((a) => a.endsWith('.js'))!), 'utf8');
    expect(js).not.toMatch(/["'`]\/assets\//);
    fs.rmSync(outDir, { recursive: true, force: true });
  }, 25000);
});
