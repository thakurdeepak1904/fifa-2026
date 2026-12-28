// @vitest-environment jsdom
/**
 * Agent 15 — Electron desktop shell tests.
 * electron/main.cjs and electron/preload.cjs are loaded with a mocked 'electron'
 * module injected into Node's require cache (the Electron binary is not installed).
 * App.tsx's handling of menu actions is tested in jsdom with a stubbed window.fifaDesktop.
 */
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'module';
import * as fs from 'fs';
import * as os from 'os';
import * as path from 'path';
import { execFileSync } from 'child_process';
import React from 'react';
import { render, screen, act, cleanup, fireEvent } from '@testing-library/react';

// ---------- mocks for the App (UI) part ----------
vi.mock('../src/render/StadiumRenderer', () => ({
  StadiumRenderer: class {
    syncAndRender() {}
    resize() {}
    dispose() {}
  },
}));
vi.mock('../src/audio/soundEngine', () => ({
  soundEngine: new Proxy(
    {},
    { get: (_t, prop) => (prop === 'then' ? undefined : () => undefined) },
  ),
}));
vi.mock('../src/game/engine', async (importOriginal) => {
  const mod = await importOriginal<typeof import('../src/game/engine')>();
  return { ...mod, createMatchState: vi.fn((...args: Parameters<typeof mod.createMatchState>) => mod.createMatchState(...args)) };
});

import { App } from '../src/App';
import * as engine from '../src/game/engine';
import { createDefaultSave } from '../src/modes/storage';

const nodeRequire = createRequire(import.meta.url);
const ROOT = path.resolve(__dirname, '..');
const MAIN_PATH = path.join(ROOT, 'electron', 'main.cjs');
const PRELOAD_PATH = path.join(ROOT, 'electron', 'preload.cjs');

// ---------- fake electron ----------
type Handler = (...args: any[]) => any;

function makeFakeElectron(userData: string) {
  const ipcHandlers: Record<string, Handler> = {};
  const appEvents: Record<string, Handler> = {};
  const windows: any[] = [];
  let menuTemplate: any[] | null = null;
  const shell = { openExternal: vi.fn() };

  class FakeWebContents {
    handlers: Record<string, Handler> = {};
    openHandler: Handler | null = null;
    send = vi.fn();
    on(ev: string, fn: Handler) { this.handlers[ev] = fn; }
    setWindowOpenHandler(fn: Handler) { this.openHandler = fn; }
  }
  class FakeBrowserWindow {
    opts: any;
    webContents = new FakeWebContents();
    events: Record<string, Handler> = {};
    full = false;
    destroyed = false;
    show = vi.fn();
    loadFile = vi.fn(() => Promise.resolve());
    loadURL = vi.fn(() => Promise.resolve());
    constructor(opts: any) { this.opts = opts; windows.push(this); }
    static getAllWindows() { return windows.filter((w) => !w.destroyed); }
    once(ev: string, fn: Handler) { this.events[ev] = fn; }
    on(ev: string, fn: Handler) { this.events[ev] = fn; }
    isDestroyed() { return this.destroyed; }
    isFullScreen() { return this.full; }
    setFullScreen(v: boolean) { this.full = v; }
  }
  const app = {
    getPath: vi.fn(() => userData),
    whenReady: () => Promise.resolve(),
    on: (ev: string, fn: Handler) => { appEvents[ev] = fn; },
    quit: vi.fn(),
    getName: () => 'fifa-2026-desktop',
    getVersion: () => '1.0.0',
  };
  const electron = {
    app,
    BrowserWindow: FakeBrowserWindow,
    Menu: {
      buildFromTemplate: (t: any[]) => t,
      setApplicationMenu: (t: any[]) => { menuTemplate = t; },
    },
    ipcMain: { handle: (ch: string, fn: Handler) => { ipcHandlers[ch] = fn; } },
    shell,
  };
  return { electron, ipcHandlers, appEvents, windows, shell, app, getMenu: () => menuTemplate };
}

function injectElectron(fake: unknown) {
  const electronPath = nodeRequire.resolve('electron');
  nodeRequire.cache[electronPath] = {
    id: electronPath, filename: electronPath, loaded: true, exports: fake,
  } as any;
}

async function loadMain(env: Record<string, string | undefined> = {}) {
  const userData = fs.mkdtempSync(path.join(os.tmpdir(), 'agent15-ud-'));
  const fake = makeFakeElectron(userData);
  injectElectron(fake.electron);
  const saved: Record<string, string | undefined> = {};
  for (const k of Object.keys(env)) { saved[k] = process.env[k]; if (env[k] === undefined) delete process.env[k]; else process.env[k] = env[k]; }
  delete nodeRequire.cache[MAIN_PATH];
  nodeRequire(MAIN_PATH);
  await Promise.resolve();
  await new Promise((r) => setTimeout(r, 0));
  for (const k of Object.keys(env)) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; }
  return { ...fake, userData };
}

function flattenMenu(template: any[]): any[] {
  const out: any[] = [];
  for (const top of template) for (const item of top.submenu || []) out.push(item);
  return out;
}

function loadPreload() {
  let exposed: any = null;
  const listeners: Record<string, Handler[]> = {};
  const ipcRenderer = {
    invoke: vi.fn((ch: string, ...a: any[]) => Promise.resolve({ ch, a })),
    on: (ch: string, fn: Handler) => { (listeners[ch] ||= []).push(fn); },
    removeListener: (ch: string, fn: Handler) => { listeners[ch] = (listeners[ch] || []).filter((f) => f !== fn); },
  };
  injectElectron({
    contextBridge: { exposeInMainWorld: (key: string, api: any) => { if (key === 'fifaDesktop') exposed = api; } },
    ipcRenderer,
  });
  delete nodeRequire.cache[PRELOAD_PATH];
  nodeRequire(PRELOAD_PATH);
  const emit = (ch: string, ...a: any[]) => (listeners[ch] || []).forEach((f) => f({}, ...a));
  return { api: exposed, ipcRenderer, emit, listeners };
}

function allowedMenuActions(): Set<string> {
  const src = fs.readFileSync(PRELOAD_PATH, 'utf-8');
  const m = src.match(/ALLOWED_MENU_ACTIONS\s*=\s*new Set\(\[([\s\S]*?)\]\)/);
  expect(m).not.toBeNull();
  return new Set([...m![1].matchAll(/'([^']+)'/g)].map((x) => x[1]));
}

// =====================================================================
describe('electron/main.cjs — window creation & security', () => {
  it('creates one window with secure webPreferences and an existing preload', async () => {
    const { windows } = await loadMain({ VITE_DEV_SERVER_URL: undefined });
    expect(windows.length).toBe(1);
    const wp = windows[0].opts.webPreferences;
    expect(wp.contextIsolation).toBe(true);
    expect(wp.nodeIntegration).toBe(false);
    expect(wp.sandbox).toBe(true);
    expect(wp.webSecurity).not.toBe(false);
    expect(fs.existsSync(wp.preload)).toBe(true);
    expect(path.resolve(wp.preload)).toBe(PRELOAD_PATH);
    expect(windows[0].opts.show).toBe(false);
    windows[0].events['ready-to-show']();
    expect(windows[0].show).toHaveBeenCalled();
  });

  it('loads dist/index.html in production, and the build references only relative assets that exist', async () => {
    const { windows } = await loadMain({ VITE_DEV_SERVER_URL: undefined });
    expect(windows[0].loadFile).toHaveBeenCalledTimes(1);
    const target = windows[0].loadFile.mock.calls[0][0] as string;
    expect(path.resolve(target)).toBe(path.join(ROOT, 'dist', 'index.html'));
    expect(fs.existsSync(target)).toBe(true);
    const html = fs.readFileSync(target, 'utf-8');
    const refs = [...html.matchAll(/(?:src|href)="([^"]+)"/g)].map((m) => m[1]);
    expect(refs.length).toBeGreaterThan(0);
    for (const r of refs) {
      expect(r.startsWith('/')).toBe(false); // base './' — absolute paths break under file://
      expect(fs.existsSync(path.join(ROOT, 'dist', r))).toBe(true);
    }
    // the hero image App.tsx loads from ./assets must be present in the build
    expect(fs.existsSync(path.join(ROOT, 'dist', 'assets', 'hero_stadium.jpg'))).toBe(true);
  });

  it('loads the dev server URL when VITE_DEV_SERVER_URL is set', async () => {
    const { windows } = await loadMain({ VITE_DEV_SERVER_URL: 'http://127.0.0.1:5173' });
    expect(windows[0].loadURL).toHaveBeenCalledWith('http://127.0.0.1:5173');
    expect(windows[0].loadFile).not.toHaveBeenCalled();
  });

  it('window.open is always denied; only https URLs go to the external browser', async () => {
    const { windows, shell } = await loadMain();
    const oh = windows[0].webContents.openHandler!;
    for (const url of ['https://example.com', 'http://example.com', 'file:///etc/passwd', 'javascript:alert(1)', 'smb://host/share']) {
      expect(oh({ url })).toEqual({ action: 'deny' });
    }
    expect(shell.openExternal).toHaveBeenCalledTimes(1);
    expect(shell.openExternal).toHaveBeenCalledWith('https://example.com');
  });

  it('blocks navigation to remote web pages', async () => {
    const { windows } = await loadMain();
    const nav = windows[0].webContents.handlers['will-navigate'];
    for (const url of ['https://evil.example.com/', 'http://example.com', 'javascript:alert(1)']) {
      const ev = { preventDefault: vi.fn() };
      nav(ev, url);
      expect(ev.preventDefault).toHaveBeenCalled();
    }
    const ok = { preventDefault: vi.fn() };
    nav(ok, 'file://' + path.join(ROOT, 'dist', 'index.html'));
    expect(ok.preventDefault).not.toHaveBeenCalled();
  });

  it('BUG: will-navigate prefix check lets look-alike hosts through (http://localhost.evil.com, http://127.0.0.1.evil.com)', async () => {
    const { windows } = await loadMain();
    const nav = windows[0].webContents.handlers['will-navigate'];
    for (const url of ['http://localhost.evil.com/pwn.html', 'http://127.0.0.1.nip.evil.com/', 'http://localhostattacker.net/']) {
      const ev = { preventDefault: vi.fn() };
      nav(ev, url);
      expect(ev.preventDefault, url).toHaveBeenCalled();
    }
  });

  it('BUG: in production, will-navigate allows any file:// page and any localhost server (not only the bundled app)', async () => {
    const { windows } = await loadMain({ VITE_DEV_SERVER_URL: undefined });
    const nav = windows[0].webContents.handlers['will-navigate'];
    for (const url of ['file:///tmp/downloaded.html', 'file:///etc/passwd', 'http://localhost:8080/', 'http://127.0.0.1:9999/x']) {
      const ev = { preventDefault: vi.fn() };
      nav(ev, url);
      expect(ev.preventDefault, url).toHaveBeenCalled();
    }
  });
});

describe('electron/main.cjs — menu', () => {
  it('every menu click sends an action that preload forwards (no silently filtered actions)', async () => {
    const { windows, getMenu } = await loadMain();
    const allowed = allowedMenuActions();
    const items = flattenMenu(getMenu()!).filter((i) => typeof i.click === 'function');
    expect(items.length).toBeGreaterThan(5);
    for (const item of items) {
      windows[0].webContents.send.mockClear();
      item.click();
      expect(windows[0].webContents.send).toHaveBeenCalledTimes(1);
      const [channel, action] = windows[0].webContents.send.mock.calls[0];
      expect(channel).toBe('menu-action');
      expect(allowed.has(action), `${item.label} -> ${action}`).toBe(true);
    }
  });

  it('has quit and fullscreen roles; menu clicks after the window closed do not crash', async () => {
    const { windows, getMenu } = await loadMain();
    const items = flattenMenu(getMenu()!);
    expect(items.some((i) => i.role === 'quit')).toBe(true);
    expect(items.some((i) => i.role === 'togglefullscreen')).toBe(true);
    windows[0].events['closed']();
    for (const i of items.filter((x) => typeof x.click === 'function')) expect(() => i.click()).not.toThrow();
    windows[0].destroyed = true;
    expect(() => items.find((i) => typeof i.click === 'function').click()).not.toThrow();
  });
});

describe('electron/main.cjs — IPC handlers & lifecycle', () => {
  it('save:write / save:load / save:clear round-trip atomically in userData', async () => {
    const { ipcHandlers, userData } = await loadMain();
    expect(await ipcHandlers['save:load']()).toBeNull();
    const data = { version: 1, settings: { muted: true }, nested: { a: [1, 2, 3] } };
    expect(await ipcHandlers['save:write']({}, data)).toEqual({ ok: true });
    const file = await ipcHandlers['save:path']();
    expect(path.dirname(file)).toBe(userData);
    expect(fs.existsSync(file + '.tmp')).toBe(false);
    expect(await ipcHandlers['save:load']()).toEqual(data);
    expect(await ipcHandlers['save:clear']()).toEqual({ ok: true });
    expect(await ipcHandlers['save:load']()).toBeNull();
    expect(await ipcHandlers['save:clear']()).toEqual({ ok: true }); // idempotent
  });

  it('save:write rejects non-object payloads and corrupt files load as null', async () => {
    const { ipcHandlers } = await loadMain();
    for (const bad of [null, undefined, 42, 'str', [1, 2], true]) {
      const r = await ipcHandlers['save:write']({}, bad);
      expect(r.ok).toBe(false);
    }
    const file = await ipcHandlers['save:path']();
    fs.writeFileSync(file, '{not json');
    const errSpy = vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(await ipcHandlers['save:load']()).toBeNull();
    // unserialisable data (BigInt) is reported, not thrown
    const r = await ipcHandlers['save:write']({}, { n: BigInt(1) });
    expect(r.ok).toBe(false);
    errSpy.mockRestore();
  });

  it('app:toggleFullscreen toggles and reports state; safe with no window', async () => {
    const { ipcHandlers, windows } = await loadMain();
    expect(await ipcHandlers['app:toggleFullscreen']()).toBe(true);
    expect(windows[0].full).toBe(true);
    expect(await ipcHandlers['app:toggleFullscreen']()).toBe(false);
    windows[0].events['closed']();
    expect(await ipcHandlers['app:toggleFullscreen']()).toBe(false);
  });

  it('app:quit quits; window-all-closed quits on Linux; app:info reports desktop', async () => {
    const { ipcHandlers, appEvents, app } = await loadMain();
    await ipcHandlers['app:quit']();
    expect(app.quit).toHaveBeenCalledTimes(1);
    if (process.platform !== 'darwin') {
      appEvents['window-all-closed']();
      expect(app.quit).toHaveBeenCalledTimes(2);
    }
    const info = await ipcHandlers['app:info']();
    expect(info.isDesktop).toBe(true);
    expect(info.version).toBe('1.0.0');
  });

  it('activate re-creates a window only when none are open', async () => {
    const { appEvents, windows } = await loadMain();
    appEvents['activate']();
    expect(windows.length).toBe(1);
    windows[0].destroyed = true;
    appEvents['activate']();
    expect(windows.length).toBe(2);
  });
});

// =====================================================================
describe('electron/preload.cjs', () => {
  it('exposes only the expected API on window.fifaDesktop and routes to the right IPC channels', async () => {
    const { api, ipcRenderer } = loadPreload();
    expect(api).toBeTruthy();
    expect(Object.keys(api).sort()).toEqual(
      ['clearSave', 'getAppInfo', 'getSavePath', 'isDesktop', 'loadSave', 'onMenuAction', 'quit', 'toggleFullscreen', 'writeSave'].sort(),
    );
    expect(api.isDesktop).toBe(true);
    // no raw ipcRenderer / require leaks
    expect(Object.values(api).includes(ipcRenderer)).toBe(false);
    await api.writeSave({ a: 1 });
    expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('save:write', { a: 1 });
    await api.loadSave(); expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('save:load');
    await api.clearSave(); expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('save:clear');
    await api.toggleFullscreen(); expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('app:toggleFullscreen');
    await api.quit(); expect(ipcRenderer.invoke).toHaveBeenLastCalledWith('app:quit');
  });

  it('onMenuAction forwards only allow-listed string actions and unsubscribes cleanly', () => {
    const { api, emit, listeners } = loadPreload();
    const cb = vi.fn();
    const off = api.onMenuAction(cb);
    emit('menu-action', 'home');
    emit('menu-action', 'rm -rf');
    emit('menu-action', { action: 'home' });
    emit('menu-action', 42);
    expect(cb).toHaveBeenCalledTimes(1);
    expect(cb).toHaveBeenCalledWith('home');
    off();
    expect(listeners['menu-action'].length).toBe(0);
    emit('menu-action', 'home');
    expect(cb).toHaveBeenCalledTimes(1);
    expect(typeof api.onMenuAction('not a function')).toBe('function');
  });
});

// =====================================================================
describe('App.tsx handling of desktop menu actions', () => {
  let menuCb: ((a: string) => void) | undefined;
  let stored: any;
  let writeSave: ReturnType<typeof vi.fn>;

  function installDesktop(initial: any) {
    stored = initial;
    writeSave = vi.fn(async (d: any) => { stored = d; return { ok: true }; });
    (window as any).fifaDesktop = {
      isDesktop: true,
      loadSave: vi.fn(async () => stored),
      writeSave,
      clearSave: vi.fn(async () => ({ ok: true })),
      getSavePath: vi.fn(async () => '/tmp/save.json'),
      getAppInfo: vi.fn(async () => ({})),
      toggleFullscreen: vi.fn(async () => true),
      quit: vi.fn(async () => undefined),
      onMenuAction: (cb: (a: string) => void) => { menuCb = cb; return () => { menuCb = undefined; }; },
    };
  }

  async function renderApp() {
    render(React.createElement(App));
    await act(async () => { await Promise.resolve(); await new Promise((r) => setTimeout(r, 0)); });
    expect(menuCb).toBeTypeOf('function');
  }

  async function startQuickMatch() {
    await act(async () => { fireEvent.click(document.querySelector('#cta-quick-match')!); });
    // MatchView renders its HUD after the first rAF ticks
    await act(async () => { await new Promise((r) => setTimeout(r, 250)); });
  }

  async function menu(action: string) {
    await act(async () => { menuCb!(action); await new Promise((r) => setTimeout(r, 150)); });
  }

  beforeEach(() => {
    menuCb = undefined;
    (engine.createMatchState as any).mockClear();
  });
  afterEach(() => {
    cleanup();
    delete (window as any).fifaDesktop;
  });

  it('subscribes to menu actions and navigates for home/kickoff/settings/controls; unsubscribes on unmount', async () => {
    installDesktop(null);
    await renderApp();
    expect(screen.getByText('Desktop App')).toBeTruthy();
    await menu('settings');
    expect(document.querySelector('#nav-settings')!.className).toContain('active');
    await menu('kickoff');
    expect(document.querySelector('#nav-kickoff')!.className).toContain('active');
    await menu('controls');
    expect(document.querySelector('#nav-settings')!.className).toContain('active');
    await menu('home');
    expect(document.querySelector('#nav-home')!.className).toContain('active');
    cleanup();
    expect(menuCb).toBeUndefined();
  });

  it('menu "mute" toggles mute and persists it via writeSave', async () => {
    installDesktop(null);
    await renderApp();
    await menu('mute');
    expect(writeSave).toHaveBeenCalled();
    expect(writeSave.mock.calls.at(-1)![0].settings.muted).toBe(true);
    await menu('mute');
    expect(writeSave.mock.calls.at(-1)![0].settings.muted).toBe(false);
  });

  it('control: the in-match PAUSE chip opens the pause menu (harness check)', async () => {
    installDesktop(null);
    await renderApp();
    await startQuickMatch();
    expect(screen.queryByTestId('pause-modal')).toBeNull();
    await act(async () => { fireEvent.click(document.querySelector('#btn-pause-match')!); });
    expect(screen.queryByTestId('pause-modal')).not.toBeNull();
  });

  it('BUG: menu "Game > Pause / Resume" (action "pause") does nothing during a match', async () => {
    installDesktop(null);
    await renderApp();
    await startQuickMatch();
    expect(document.querySelector('#btn-pause-match')).not.toBeNull();
    await menu('pause');
    expect(screen.queryByTestId('pause-modal')).not.toBeNull();
  });

  it('BUG: menu "View > Cycle Camera" (action "camera") does nothing during a match', async () => {
    installDesktop(null);
    await renderApp();
    await startQuickMatch();
    const chip = () => document.querySelector('#btn-cycle-camera')!.textContent!.trim();
    const before = chip();
    await menu('camera');
    expect(chip()).not.toBe(before);
  });

  it('menu "Main Menu" during a match leaves the match', async () => {
    installDesktop(null);
    await renderApp();
    await startQuickMatch();
    expect(document.querySelector('#btn-pause-match')).not.toBeNull();
    await menu('home');
    expect(document.querySelector('#btn-pause-match')).toBeNull();
    expect(document.querySelector('#nav-home')!.className).toContain('active');
  });

  it('control: the home-screen Penalty Shootout button uses the saved default difficulty', async () => {
    const save = createDefaultSave();
    save.settings.defaultDifficulty = 'legendary';
    installDesktop(save);
    await renderApp();
    await act(async () => { fireEvent.click(document.querySelector('#cta-penalties')!); });
    const calls = (engine.createMatchState as any).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.at(-1)[2].difficulty).toBe('legendary');
  });

  it('BUG: menu "Penalty Shootout" ignores the loaded save (stale closure) — uses default difficulty instead of the saved one', async () => {
    const save = createDefaultSave();
    save.settings.defaultDifficulty = 'legendary';
    installDesktop(save);
    await renderApp();
    await menu('penalties');
    const calls = (engine.createMatchState as any).mock.calls;
    expect(calls.length).toBeGreaterThan(0);
    expect(calls.at(-1)[2].difficulty).toBe('legendary');
  });
});

// =====================================================================
describe('packaging: package.json, start-desktop.sh, .desktop entry, CSP', () => {
  const pkg = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf-8'));

  it('"main" points at electron/main.cjs and `npm run desktop` = electron . (works after a build)', () => {
    expect(fs.existsSync(path.join(ROOT, pkg.main))).toBe(true);
    expect(pkg.main.endsWith('.cjs')).toBe(true); // package is "type":"module"; main must stay CJS
    expect(pkg.scripts.desktop).toMatch(/^electron \.$/);
    expect(pkg.devDependencies.electron).toBeTruthy();
    expect(pkg.devDependencies['electron-builder']).toBeTruthy();
  });

  it('electron-builder files include main, preload and the built renderer; output matches start-desktop.sh', () => {
    const files: string[] = pkg.build.files;
    expect(files).toContain('electron/**/*');
    expect(files).toContain('dist/**/*');
    expect(files).toContain('package.json');
    const sh = fs.readFileSync(path.join(ROOT, 'start-desktop.sh'), 'utf-8');
    const out = pkg.build.directories.output;
    expect(sh).toContain(`./${out}/linux-unpacked/${pkg.build.linux.executableName}`);
    // dist-electron must not be swallowed by the renderer build's emptyOutDir or by `files`
    expect(out).not.toBe('dist');
  });

  it('start-desktop.sh is executable and valid bash', () => {
    const p = path.join(ROOT, 'start-desktop.sh');
    expect(fs.statSync(p).mode & 0o111).not.toBe(0);
    execFileSync('bash', ['-n', p]);
  });

  it('BUG: start-desktop.sh does not rebuild when dist/ exists but has no index.html (failed/partial build) and launches a blank app', () => {
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'agent15-sh-'));
    fs.copyFileSync(path.join(ROOT, 'start-desktop.sh'), path.join(tmp, 'start-desktop.sh'));
    fs.mkdirSync(path.join(tmp, 'dist')); // empty dist (e.g. vite emptied it then failed)
    const bin = path.join(tmp, 'bin');
    fs.mkdirSync(bin);
    const log = path.join(tmp, 'log');
    for (const name of ['npm', 'npx']) {
      fs.writeFileSync(path.join(bin, name), `#!/usr/bin/env bash\necho "${name} $*" >> "${log}"\n`, { mode: 0o755 });
    }
    execFileSync('bash', [path.join(tmp, 'start-desktop.sh')], { env: { ...process.env, PATH: `${bin}:${process.env.PATH}` } });
    const calls = fs.readFileSync(log, 'utf-8');
    expect(calls).toContain('npx electron');
    expect(calls).toContain('npm run build');
  });

  // Test edited by fixer D: the shipped .desktop file is now a template (Exec=@APPDIR@/start-desktop.sh)
  // that `start-desktop.sh --install-desktop-entry` fills in with the checkout's real path, so the
  // intent (the launcher that gets installed points at a script that exists) is checked on the
  // installed entry instead of the template.
  it('regression: fifa-2026-desktop.desktop does not hard-code a path; the installed entry points at this checkout', () => {
    const entry = fs.readFileSync(path.join(ROOT, 'fifa-2026-desktop.desktop'), 'utf-8');
    expect(entry).toMatch(/^Type=Application$/m);
    expect(entry).not.toMatch(/\/home\/antigravity/);
    expect(entry.match(/^Exec=(\S+)/m)![1]).toBe('@APPDIR@/start-desktop.sh');
    const xdg = fs.mkdtempSync(path.join(os.tmpdir(), 'agent15-xdg-'));
    execFileSync('bash', [path.join(ROOT, 'start-desktop.sh'), '--install-desktop-entry'], { env: { ...process.env, XDG_DATA_HOME: xdg } });
    const installed = fs.readFileSync(path.join(xdg, 'applications', 'fifa-2026-desktop.desktop'), 'utf-8');
    const exec = installed.match(/^Exec=(\S+)/m)![1];
    expect(installed).not.toContain('@APPDIR@');
    expect(fs.existsSync(exec), exec).toBe(true);
    expect(fs.realpathSync(exec)).toBe(fs.realpathSync(path.join(ROOT, 'start-desktop.sh')));
  });

  it('index.html (source and built) carries a CSP that blocks remote scripts/connections', () => {
    for (const f of ['index.html', 'dist/index.html']) {
      const html = fs.readFileSync(path.join(ROOT, f), 'utf-8');
      const csp = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)![1];
      expect(csp).toMatch(/default-src 'self'/);
      expect(csp).not.toMatch(/https?:|\*/);
    }
  });

  it("BUG: CSP allows 'unsafe-eval' for scripts although the production bundle never uses eval/new Function", () => {
    const bundle = fs.readdirSync(path.join(ROOT, 'dist', 'assets')).filter((f) => f.endsWith('.js'));
    for (const b of bundle) {
      const js = fs.readFileSync(path.join(ROOT, 'dist', 'assets', b), 'utf-8');
      expect(/new Function\(|[^\w.$]eval\(/.test(js)).toBe(false);
    }
    const csp = fs.readFileSync(path.join(ROOT, 'dist', 'index.html'), 'utf-8').match(/Content-Security-Policy" content="([^"]+)"/)![1];
    expect(csp).not.toContain("'unsafe-eval'");
  });
});
