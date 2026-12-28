// @vitest-environment jsdom
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import React from 'react';
import { createRequire } from 'module';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';
import {
  createDefaultSave,
  sanitizeSaveData,
  loadSaveData,
  persistSaveData,
  clearSaveData,
  importSaveJson,
  exportSaveJson,
  DEFAULT_SETTINGS,
} from '../src/modes/storage';
import type { SaveData } from '../src/game/types';

// ---- heavy modules mocked for App rendering ----
vi.mock('../src/audio/soundEngine', () => {
  const fn = () => undefined;
  const soundEngine = new Proxy({}, { get: () => fn });
  return { soundEngine };
});
vi.mock('../src/ui/MatchView', () => ({
  MatchView: (props: { matchSettings: { difficulty: string } }) =>
    React.createElement('div', { 'data-testid': 'match-view' }, `difficulty:${props.matchSettings.difficulty}`),
}));

const KEY = 'fifa2026_desktop_save_v1';

function deferred<T>() {
  let resolve!: (v: T) => void;
  let reject!: (e: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

beforeEach(() => {
  window.localStorage.clear();
  delete (window as { fifaDesktop?: unknown }).fifaDesktop;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (window as { fifaDesktop?: unknown }).fifaDesktop;
});

// =====================================================================
// storage.ts — pure / localStorage path
// =====================================================================
describe('createDefaultSave / sanitizeSaveData', () => {
  it('default saves are independent objects (no shared mutable settings)', () => {
    const a = createDefaultSave();
    const b = createDefaultSave();
    a.settings.masterVolume = 1;
    a.skillHighScores.shooting = 50;
    a.recentMatches.push({} as never);
    expect(b.settings.masterVolume).toBe(DEFAULT_SETTINGS.masterVolume);
    expect(b.skillHighScores.shooting).toBe(0);
    expect(b.recentMatches).toEqual([]);
    expect(DEFAULT_SETTINGS.masterVolume).toBe(80);
  });

  it('non-object inputs give a default save', () => {
    for (const raw of [null, undefined, 42, 'str', [], [1, 2], true]) {
      const s = sanitizeSaveData(raw);
      expect(s.version).toBe(1);
      expect(s.settings).toEqual(DEFAULT_SETTINGS);
      expect(s.tournament).toBeNull();
      expect(s.career).toBeNull();
    }
  });

  it('partial / old saves keep what is valid and fill missing fields with defaults', () => {
    const s = sanitizeSaveData({ version: 0, settings: { masterVolume: 10 }, skillHighScores: { rondo: 7 } });
    expect(s.settings.masterVolume).toBe(10);
    expect(s.settings.crowdVolume).toBe(DEFAULT_SETTINGS.crowdVolume);
    expect(s.skillHighScores).toEqual({ shooting: 0, freekick: 0, rondo: 7 });
    expect(s.customTactics).toEqual({});
    expect(s.recentMatches).toEqual([]);
  });

  it('invalid setting values are clamped / reset, never NaN', () => {
    const s = sanitizeSaveData({
      settings: {
        masterVolume: 500, crowdVolume: -3, sfxVolume: NaN, muted: 'yes',
        defaultDifficulty: 'godlike', defaultHalfLength: 99, defaultCamera: 'drone',
        controlScheme: 'joystick', assistLevel: 'full', graphicsQuality: 'ultra', showRadar: 0,
      },
      skillHighScores: { shooting: -5, freekick: Infinity, rondo: 'x' },
    });
    expect(s.settings.masterVolume).toBe(100);
    expect(s.settings.crowdVolume).toBe(0);
    expect(s.settings.sfxVolume).toBe(DEFAULT_SETTINGS.sfxVolume);
    expect(s.settings.muted).toBe(false);
    expect(s.settings.defaultDifficulty).toBe('professional');
    expect(s.settings.defaultHalfLength).toBe(2);
    expect(s.settings.defaultCamera).toBe('tele');
    expect(s.settings.controlScheme).toBe('wasd');
    expect(s.settings.assistLevel).toBe('assisted');
    expect(s.settings.graphicsQuality).toBe('high');
    expect(s.settings.showRadar).toBe(true);
    expect(s.skillHighScores).toEqual({ shooting: 0, freekick: 0, rondo: 0 });
  });

  it('every value the Settings screen can produce survives a sanitize round-trip', () => {
    const combos: Array<Partial<SaveData['settings']>> = [];
    for (const d of ['amateur', 'semi-pro', 'professional', 'world-class', 'legendary'] as const) combos.push({ defaultDifficulty: d });
    for (const h of [1, 2, 3, 4, 6]) combos.push({ defaultHalfLength: h });
    for (const c of ['tele', 'dynamic', 'pro', 'tactical'] as const) combos.push({ defaultCamera: c });
    for (const g of ['low', 'medium', 'high'] as const) combos.push({ graphicsQuality: g });
    for (const cs of ['wasd', 'arrows'] as const) combos.push({ controlScheme: cs });
    for (const a of ['assisted', 'semi', 'manual'] as const) combos.push({ assistLevel: a });
    combos.push({ muted: true, showRadar: false, showControlsHint: false, showCommentary: false, colorblindSafeKits: true, masterVolume: 0, crowdVolume: 100, sfxVolume: 37 });
    for (const patch of combos) {
      const settings = { ...DEFAULT_SETTINGS, ...patch };
      expect(sanitizeSaveData({ settings }).settings).toEqual(settings);
    }
  });

  it('recentMatches is capped at 25 keeping the newest (front) entries', () => {
    const recent = Array.from({ length: 40 }, (_, i) => ({ date: String(i), homeTeamId: 'a', awayTeamId: 'b', homeScore: i, awayScore: 0, mode: 'kickoff' }));
    const s = sanitizeSaveData({ recentMatches: recent });
    expect(s.recentMatches).toHaveLength(25);
    expect(s.recentMatches[0].homeScore).toBe(0);
  });

  it('BUG: a tournament kept by the sanitizer has the fields the UI dereferences', () => {
    // A truncated / hand-edited / imported save with only `matches` passes validation.
    const s = sanitizeSaveData({ tournament: { matches: [] } });
    if (s.tournament !== null) {
      expect(typeof s.tournament.currentStage).toBe('string');
      expect(typeof s.tournament.userTeamId).toBe('string');
      expect(Array.isArray(s.tournament.teamIds)).toBe(true);
      expect(typeof s.tournament.groups).toBe('object');
    }
  });

  it('BUG: a career kept by the sanitizer has the fields the UI dereferences', () => {
    const s = sanitizeSaveData({ career: { fixtures: [] } });
    if (s.career !== null) {
      expect(typeof s.career.teamId).toBe('string');
      expect(typeof s.career.season).toBe('number');
      expect(Array.isArray(s.career.leagueTeamIds)).toBe(true);
      expect(typeof s.career.customTeams).toBe('object');
    }
  });

});

describe('localStorage path', () => {
  it('persist -> load round-trips progress and stamps updatedAt', async () => {
    const save = createDefaultSave();
    save.settings.masterVolume = 33;
    save.skillHighScores.freekick = 12;
    save.updatedAt = '2000-01-01T00:00:00.000Z';
    const res = await persistSaveData(save);
    expect(res).toEqual({ ok: true });
    const loaded = await loadSaveData();
    expect(loaded.settings.masterVolume).toBe(33);
    expect(loaded.skillHighScores.freekick).toBe(12);
    expect(loaded.updatedAt).not.toBe('2000-01-01T00:00:00.000Z');
    // persist does not mutate its input
    expect(save.updatedAt).toBe('2000-01-01T00:00:00.000Z');
  });

  it('missing / empty / corrupted JSON loads as a default save', async () => {
    expect((await loadSaveData()).settings).toEqual(DEFAULT_SETTINGS);
    for (const raw of ['', '{', 'not json', 'null', '[]', '"str"', '{"settings":']) {
      window.localStorage.setItem(KEY, raw);
      const s = await loadSaveData();
      expect(s.settings).toEqual(DEFAULT_SETTINGS);
      expect(s.tournament).toBeNull();
    }
  });

  it('getItem throwing (storage disabled) falls back to defaults', async () => {
    vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
      throw new DOMException('denied', 'SecurityError');
    });
    const s = await loadSaveData();
    expect(s.settings).toEqual(DEFAULT_SETTINGS);
  });

  it('setItem failure (quota) resolves { ok:false } instead of throwing', async () => {
    vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
      throw new DOMException('full', 'QuotaExceededError');
    });
    const res = await persistSaveData(createDefaultSave());
    expect(res.ok).toBe(false);
    expect(res.error).toMatch(/full|Quota/);
  });

  it('huge save (> quota) reports failure and leaves the previous save intact', async () => {
    const small = createDefaultSave();
    small.skillHighScores.shooting = 5;
    await persistSaveData(small);
    const huge = createDefaultSave();
    (huge.customTactics as Record<string, unknown>).blob = { s: 'x'.repeat(12 * 1024 * 1024) };
    const res = await persistSaveData(huge);
    expect(res.ok).toBe(false);
    expect((await loadSaveData()).skillHighScores.shooting).toBe(5);
  });

  it('clearSaveData removes the stored save; clear errors are swallowed', async () => {
    const s = createDefaultSave();
    s.skillHighScores.rondo = 9;
    await persistSaveData(s);
    await clearSaveData();
    expect(window.localStorage.getItem(KEY)).toBeNull();
    vi.spyOn(Storage.prototype, 'removeItem').mockImplementation(() => {
      throw new Error('boom');
    });
    await expect(clearSaveData()).resolves.toBeUndefined();
  });

  it('export -> import round-trips; invalid import is rejected', () => {
    const s = createDefaultSave();
    s.settings.defaultCamera = 'pro';
    const r = importSaveJson(exportSaveJson(s));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.data.settings.defaultCamera).toBe('pro');
    expect(importSaveJson('{').ok).toBe(false);
    expect(importSaveJson('[]').ok).toBe(false);
    expect(importSaveJson('null').ok).toBe(false);
    expect(importSaveJson('5').ok).toBe(false);
  });
});

// =====================================================================
// storage.ts — desktop (window.fifaDesktop) path
// =====================================================================
function installDesktop(overrides: Partial<NonNullable<Window['fifaDesktop']>> = {}) {
  const api = {
    isDesktop: true,
    loadSave: vi.fn(async () => null as unknown),
    writeSave: vi.fn(async () => ({ ok: true })),
    clearSave: vi.fn(async () => ({ ok: true })),
    getSavePath: vi.fn(async () => '/tmp/x.json'),
    getAppInfo: vi.fn(async () => ({ name: 'x', version: '1', platform: 'linux', electron: '1', isDesktop: true })),
    toggleFullscreen: vi.fn(async () => true),
    quit: vi.fn(async () => undefined),
    onMenuAction: vi.fn(() => () => undefined),
    ...overrides,
  };
  (window as { fifaDesktop?: unknown }).fifaDesktop = api;
  return api;
}

describe('desktop path', () => {
  it('loads and sanitizes IPC data; null / rejected loads give defaults; localStorage untouched', async () => {
    const api = installDesktop({ loadSave: vi.fn(async () => ({ settings: { masterVolume: 250 }, skillHighScores: { shooting: 4 } })) });
    window.localStorage.setItem(KEY, JSON.stringify({ skillHighScores: { shooting: 777 } }));
    const s = await loadSaveData();
    expect(s.settings.masterVolume).toBe(100);
    expect(s.skillHighScores.shooting).toBe(4);
    api.loadSave.mockResolvedValueOnce(null);
    expect((await loadSaveData()).skillHighScores.shooting).toBe(0);
    api.loadSave.mockRejectedValueOnce(new Error('ipc down'));
    expect((await loadSaveData()).skillHighScores.shooting).toBe(0);
  });

  it('persist sends a stamped copy over IPC and returns its result', async () => {
    const api = installDesktop({ writeSave: vi.fn(async () => ({ ok: false, error: 'disk full' })) });
    const s = createDefaultSave();
    s.updatedAt = 'old';
    const res = await persistSaveData(s);
    expect(res).toEqual({ ok: false, error: 'disk full' });
    expect(api.writeSave).toHaveBeenCalledTimes(1);
    const sent = api.writeSave.mock.calls[0][0] as SaveData;
    expect(sent.updatedAt).not.toBe('old');
    expect(window.localStorage.getItem(KEY)).toBeNull();
  });

  it('BUG: persistSaveData resolves { ok:false } (does not reject) when the IPC write throws', async () => {
    installDesktop({ writeSave: vi.fn(async () => { throw new Error('An object could not be cloned.'); }) });
    // localStorage path converts errors to {ok:false}; desktop path should behave the same,
    // because App calls `void persistSaveData(next)` and a rejection becomes an unhandled rejection.
    const outcome = await persistSaveData(createDefaultSave()).then(
      (r) => ({ resolved: true, r }),
      (e) => ({ resolved: false, e }),
    );
    expect(outcome.resolved).toBe(true);
  });

  it('BUG: clearSaveData does not reject when the IPC clear throws (same contract as browser path)', async () => {
    installDesktop({ clearSave: vi.fn(async () => { throw new Error('ipc down'); }) });
    const outcome = await clearSaveData().then(() => 'resolved', () => 'rejected');
    expect(outcome).toBe('resolved');
  });
});

// =====================================================================
// electron/main.cjs — save IPC handlers (electron mocked via require.cache)
// =====================================================================
type Handler = (event: unknown, ...args: unknown[]) => unknown;
function loadMain(userData: string) {
  const req = createRequire(import.meta.url);
  const handlers: Record<string, Handler> = {};
  const electronMock = {
    app: {
      getPath: () => userData,
      whenReady: () => new Promise(() => undefined),
      on: () => undefined,
      getName: () => 'fifa', getVersion: () => '1.0.0', quit: () => undefined,
    },
    BrowserWindow: { getAllWindows: () => [] },
    Menu: { buildFromTemplate: () => ({}), setApplicationMenu: () => undefined },
    ipcMain: { handle: (ch: string, fn: Handler) => { handlers[ch] = fn; } },
    shell: { openExternal: () => undefined },
  };
  const electronPath = req.resolve('electron');
  const mainPath = req.resolve('../electron/main.cjs');
  req.cache[electronPath] = { id: electronPath, filename: electronPath, loaded: true, exports: electronMock } as never;
  delete req.cache[mainPath];
  req(mainPath);
  delete req.cache[mainPath];
  delete req.cache[electronPath];
  return handlers;
}

describe('electron main save handlers', () => {
  let dir: string;
  let h: Record<string, Handler>;
  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'agent13-'));
    h = loadMain(path.join(dir, 'userData'));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('registers all save channels and the path is inside userData', () => {
    for (const ch of ['save:load', 'save:write', 'save:clear', 'save:path']) expect(typeof h[ch]).toBe('function');
    expect(h['save:path'](null)).toBe(path.join(dir, 'userData', 'fifa2026-save.json'));
  });

  it('load with no file returns null; write creates dirs atomically; load round-trips', () => {
    expect(h['save:load'](null)).toBeNull();
    const s = createDefaultSave();
    s.skillHighScores.shooting = 42;
    expect(h['save:write'](null, s)).toEqual({ ok: true });
    const file = h['save:path'](null) as string;
    expect(fs.existsSync(file)).toBe(true);
    expect(fs.existsSync(file + '.tmp')).toBe(false);
    expect((h['save:load'](null) as SaveData).skillHighScores.shooting).toBe(42);
    // overwrite with a stale .tmp left by a previous crash
    fs.writeFileSync(file + '.tmp', 'garbage');
    s.skillHighScores.shooting = 43;
    expect(h['save:write'](null, s)).toEqual({ ok: true });
    expect((h['save:load'](null) as SaveData).skillHighScores.shooting).toBe(43);
    expect(fs.existsSync(file + '.tmp')).toBe(false);
  });

  it('rejects non-object payloads without touching the file', () => {
    h['save:write'](null, { a: 1 });
    for (const bad of [null, undefined, [], [1], 'x', 5, true]) {
      expect(h['save:write'](null, bad)).toEqual({ ok: false, error: 'Invalid save payload' });
    }
    expect(h['save:load'](null)).toEqual({ a: 1 });
  });

  it('invalid JSON / empty file on disk loads as null (renderer then uses defaults)', () => {
    const file = h['save:path'](null) as string;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    for (const raw of ['', '{', 'nope']) {
      fs.writeFileSync(file, raw);
      expect(h['save:load'](null)).toBeNull();
    }
  });

  it('write failure (userData is a file) returns { ok:false } instead of throwing', () => {
    fs.writeFileSync(path.join(dir, 'userData'), 'i am a file');
    const r = h['save:write'](null, createDefaultSave()) as { ok: boolean; error?: string };
    expect(r.ok).toBe(false);
    expect(typeof r.error).toBe('string');
  });

  it('clear removes the file and is ok when there is no file', () => {
    h['save:write'](null, createDefaultSave());
    expect(h['save:clear'](null)).toEqual({ ok: true });
    expect(h['save:load'](null)).toBeNull();
    expect(h['save:clear'](null)).toEqual({ ok: true });
  });

  it('BUG: a corrupted save file is preserved (not silently destroyed by the next write)', () => {
    const file = h['save:path'](null) as string;
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const corrupted = '{"version":1,"career":{"fixtures":[' ; // e.g. truncated by disk error / manual edit
    fs.writeFileSync(file, corrupted);
    expect(h['save:load'](null)).toBeNull();
    // the app now starts on a default save; first settings change writes it
    h['save:write'](null, createDefaultSave());
    const files = fs.readdirSync(path.dirname(file));
    const stillThere = files.some((f) => fs.readFileSync(path.join(path.dirname(file), f), 'utf-8') === corrupted);
    expect(stillThere).toBe(true);
  });
});

// =====================================================================
// App.tsx interaction with loadSaveData / commitSave
// =====================================================================
async function renderApp() {
  const mod = await import('../src/App');
  const App = (mod as { App?: React.FC; default?: React.FC }).App ?? (mod as { default: React.FC }).default;
  return render(React.createElement(App));
}

function storedSave(): SaveData {
  const s = createDefaultSave();
  s.skillHighScores = { shooting: 999, freekick: 0, rondo: 0 };
  s.settings.defaultDifficulty = 'legendary';
  return s;
}

describe('App + storage', () => {
  it('browser: loads the stored save on start (home shows best skill score)', async () => {
    window.localStorage.setItem(KEY, JSON.stringify(storedSave()));
    await renderApp();
    await act(async () => { await Promise.resolve(); });
    expect(screen.getByText(/Best: 999 pts/)).toBeTruthy();
  });

  it('BUG: desktop: toggling mute before the IPC load finishes must not overwrite stored progress on disk', async () => {
    const d = deferred<unknown>();
    const api = installDesktop({ loadSave: vi.fn(() => d.promise) });
    await renderApp();
    fireEvent.click(screen.getByLabelText('Toggle Mute'));
    await act(async () => { d.resolve(storedSave()); await d.promise; });
    for (const call of api.writeSave.mock.calls) {
      const written = call[0] as SaveData;
      expect(written.skillHighScores.shooting).toBe(999); // career/tournament/scores must survive
    }
  });

  it('BUG: desktop: a change made before the IPC load finishes is not silently discarded', async () => {
    const d = deferred<unknown>();
    installDesktop({ loadSave: vi.fn(() => d.promise) });
    const { container } = await renderApp();
    fireEvent.click(screen.getByLabelText('Toggle Mute'));
    expect(container.querySelector('.lucide-volume-x')).not.toBeNull();
    await act(async () => { d.resolve(storedSave()); await d.promise; });
    // user muted, stored save is unmuted: the user's click should win (or input be blocked until load)
    expect(container.querySelector('.lucide-volume-x')).not.toBeNull();
  });

  it('BUG: desktop menu "Penalty Shootout" uses the loaded default difficulty, not the stale initial one', async () => {
    let menuCb: ((a: string) => void) | null = null;
    installDesktop({
      loadSave: vi.fn(async () => storedSave()),
      onMenuAction: vi.fn((cb: (a: string) => void) => { menuCb = cb; return () => undefined; }),
    });
    await renderApp();
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    expect(screen.getByText(/Best: 999 pts/)).toBeTruthy();
    await act(async () => { menuCb!('penalties'); });
    expect(screen.getByTestId('match-view').textContent).toBe('difficulty:legendary');
  });

  it('BUG: a structurally incomplete tournament in storage does not crash the app on start', async () => {
    window.localStorage.setItem(KEY, JSON.stringify({ version: 1, tournament: { matches: [] } }));
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const swallow = (e: ErrorEvent) => e.preventDefault();
    window.addEventListener('error', swallow);
    let caught: unknown = null;
    class Boundary extends React.Component<{ children: React.ReactNode }, { err: unknown }> {
      state = { err: null as unknown };
      static getDerivedStateFromError(err: unknown) { return { err }; }
      componentDidCatch(err: unknown) { caught = err; }
      render() { return this.state.err ? React.createElement('div', null, 'CRASHED') : this.props.children; }
    }
    const mod = await import('../src/App');
    const App = (mod as { App?: React.FC; default?: React.FC }).App ?? (mod as { default: React.FC }).default;
    render(React.createElement(Boundary, null, React.createElement(App)));
    await act(async () => { await Promise.resolve(); });
    window.removeEventListener('error', swallow);
    expect(caught === null ? null : String(caught)).toBeNull();
    expect(screen.queryByText('Own Every Moment on the Pitch')).not.toBeNull();
  });
});
