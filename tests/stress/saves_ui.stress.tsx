// @vitest-environment jsdom
/**
 * Save and UI stress:
 * - thousands of save round-trips and corrupted / mutated saves through import and load,
 *   then every screen rendered with each mutated save (no screen may crash);
 * - hundreds of thousands of random key events through the input manager (no stuck keys);
 * - repeated match mount/unmount (no leaked listeners or animation frames);
 * - rapid random navigation across the whole app.
 */
import React from 'react';
import { describe, it, expect, vi, beforeAll } from 'vitest';
import { render, act, cleanup, fireEvent } from '@testing-library/react';

vi.mock('../../src/render/StadiumRenderer', () => ({
  StadiumRenderer: class {
    static disposed = 0;
    syncAndRender() {}
    resize() {}
    dispose() { (this.constructor as any).disposed++; }
  },
}));
vi.mock('../../src/audio/soundEngine', () => ({
  soundEngine: new Proxy({}, { get: () => () => undefined }),
}));

import { App } from '../../src/App';
import { InputManager } from '../../src/render/inputManager';
import { createDefaultSave, exportSaveJson, importSaveJson, sanitizeSaveData } from '../../src/modes/storage';
import { createTournament, simulateAllPendingInStage } from '../../src/modes/tournament';
import { createCareer, simulateCareerMatchday } from '../../src/modes/career';
import { MatchView } from '../../src/ui/MatchView';
import { StadiumRenderer } from '../../src/render/StadiumRenderer';
import { TEAMS } from '../../src/data/teams';
import { DEFAULT_SETTINGS } from '../../src/modes/storage';
import type { MatchSettings, SaveData } from '../../src/game/types';
import { envInt, report } from './report';

const STORAGE_KEY = 'fifa2026_desktop_save_v1';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

let rafQ = new Map<number, FrameRequestCallback>();
let rafId = 0;
beforeAll(() => {
  vi.stubGlobal('requestAnimationFrame', (cb: FrameRequestCallback) => { rafId += 1; rafQ.set(rafId, cb); return rafId; });
  vi.stubGlobal('cancelAnimationFrame', (id: number) => { rafQ.delete(id); });
  vi.spyOn(console, 'error').mockImplementation(() => {});
  vi.spyOn(window, 'confirm').mockImplementation(() => true);
});
let now = 0;
function frames(n: number) {
  for (let i = 0; i < n; i++) {
    const batch = [...rafQ.values()];
    rafQ = new Map();
    now += 50;
    act(() => { for (const cb of batch) cb(now); });
  }
}

/** A realistic, busy save: a World Cup half-way, a career a few matchdays in, custom squads. */
function busySave(seed: number): SaveData {
  const s = createDefaultSave();
  let t = createTournament(TEAMS[seed % 16].id, 16, seed);
  t = simulateAllPendingInStage(t);
  s.tournament = t;
  let c = createCareer(TEAMS[seed % TEAMS.length].id, 'Stress');
  c = simulateCareerMatchday(simulateCareerMatchday(c));
  s.career = c;
  const team = TEAMS[seed % TEAMS.length];
  s.customSquads[team.id] = {
    startingIds: [...team.startingIds], benchIds: [...team.benchIds], captainId: team.captainId,
    penaltyTakerId: team.penaltyTakerId, freeKickTakerId: team.freeKickTakerId, cornerTakerId: team.cornerTakerId,
  };
  return s;
}

const JUNK: unknown[] = [null, undefined, 0, -1, NaN, 1e308, '', 'x', true, [], {}, [1, 2], { a: 1 }, '\u0000'];

/** Replace one random leaf or branch deep inside the save with junk. */
function mutate(obj: any, r: () => number): void {
  let node = obj;
  for (let depth = 0; depth < 8; depth++) {
    const keys = node && typeof node === 'object' ? Object.keys(node) : [];
    if (!keys.length) return;
    const k = keys[Math.floor(r() * keys.length)];
    const child = node[k];
    if (child && typeof child === 'object' && r() < 0.7) { node = child; continue; }
    if (r() < 0.15) delete node[k];
    else { const j = JUNK[Math.floor(r() * JUNK.length)]; node[k] = j && typeof j === 'object' ? JSON.parse(JSON.stringify(j)) : j; }
    return;
  }
}

describe('save stress', () => {
  it('round-trips and survives thousands of corrupted saves in import and load', () => {
    const N = envInt('STRESS_SAVES', 2000);
    const r = rng(99);
    const failures: string[] = [];
    const base = busySave(3);
    const baseJson = exportSaveJson(base);
    const t0 = performance.now();
    // Round-trip: import(export(save)) keeps everything.
    const back = importSaveJson(baseJson);
    if (!back.ok) failures.push('round trip failed');
    else if (JSON.stringify({ ...back.data, updatedAt: '' }) !== JSON.stringify({ ...base, updatedAt: '' })) failures.push('round trip changed data');
    for (let i = 0; i < N; i++) {
      const copy = JSON.parse(baseJson);
      const edits = 1 + Math.floor(r() * 4);
      for (let e = 0; e < edits; e++) mutate(copy, r);
      let text = JSON.stringify(copy) ?? 'null';
      if (r() < 0.1) text = text.slice(0, Math.floor(r() * text.length)); // truncated file
      try {
        const res = importSaveJson(text);
        if (res.ok) sanitizeSaveData(res.data); // sanitizing a sanitized save is a no-op that must not throw
      } catch (err) {
        failures.push(`import threw on mutation ${i}: ${String(err)}`);
      }
      if (failures.length > 5) break;
    }
    report('saves', { mutations: N, seconds: +((performance.now() - t0) / 1000).toFixed(1), saveKB: +(baseJson.length / 1024).toFixed(0), failures: failures.length });
    expect(failures).toEqual([]);
  });

  it('every screen renders with mutated saves loaded from storage (no crash screen)', async () => {
    const N = envInt('STRESS_SAVE_SCREENS', 120);
    const r = rng(2024);
    const crashes: string[] = [];
    const screens = ['nav-home', 'nav-kickoff', 'nav-tournament', 'nav-career', 'nav-squads', 'nav-skills', 'nav-settings'];
    const baseJson = JSON.stringify(busySave(5));
    for (let i = 0; i < N; i++) {
      const copy = JSON.parse(baseJson);
      for (let e = 0; e < 1 + Math.floor(r() * 3); e++) mutate(copy, r);
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(copy));
      const view = render(<App />);
      await act(async () => { await new Promise((res) => setTimeout(res, 0)); });
      for (const id of screens) {
        const btn = view.container.querySelector(`#${id}`);
        if (btn) act(() => { fireEvent.click(btn); });
        if (view.container.querySelector('[role="alert"]')) {
          const errCall = (console.error as any).mock.calls.find((c: unknown[]) => String(c[0]).includes('Screen crashed'));
          crashes.push(`save ${i}: ${id} crashed: ${errCall ? String(errCall[1]).split('\n')[0] : '?'}`);
          (console.error as any).mockClear();
          break;
        }
      }
      view.unmount();
      cleanup();
      if (crashes.length > 40) break;
    }
    window.localStorage.removeItem(STORAGE_KEY);
    report('save-screens', { saves: N, crashes: crashes.length, examples: crashes.slice(0, 40) });
    expect(crashes).toEqual([]);
  });
});

describe('input stress', () => {
  it('hundreds of thousands of random key events leave no stuck keys', () => {
    const N = envInt('STRESS_KEYS', 200000);
    const r = rng(5);
    const codes = ['KeyW', 'KeyA', 'KeyS', 'KeyD', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight', 'ShiftLeft', 'KeyJ', 'KeyK', 'KeyL', 'KeyI', 'KeyQ', 'KeyE', 'KeyR', 'KeyF', 'Space', 'Enter', 'Tab', 'KeyX', 'KeyZ', 'KeyV'];
    const im = new InputManager();
    im.setScheme('wasd');
    im.attach();
    const held = new Set<string>();
    const t0 = performance.now();
    for (let i = 0; i < N; i++) {
      const roll = r();
      const code = codes[Math.floor(r() * codes.length)];
      if (roll < 0.45) { window.dispatchEvent(new KeyboardEvent('keydown', { code, repeat: held.has(code) && r() < 0.5 })); held.add(code); }
      else if (roll < 0.9) { window.dispatchEvent(new KeyboardEvent('keyup', { code })); held.delete(code); }
      else if (roll < 0.93) { window.dispatchEvent(new Event('blur')); held.clear(); }
      else if (roll < 0.95) { im.setScheme(r() < 0.5 ? 'arrows' : 'wasd'); held.clear(); }
      else if (roll < 0.97) { im.setEnabled(r() < 0.7); held.clear(); }
      else im.sample(1 / 60);
    }
    im.setEnabled(true);
    for (const code of codes) window.dispatchEvent(new KeyboardEvent('keyup', { code }));
    im.sample(1 / 60);
    const s = im.sample(1 / 60);
    im.detach();
    report('input', { events: N, seconds: +((performance.now() - t0) / 1000).toFixed(1) });
    expect(s.moveX).toBe(0);
    expect(s.moveZ).toBe(0);
    expect(s.shoot || s.pass || s.sprint || s.through || s.lob || s.finesse || s.chip).toBe(false);
  });
});

describe('ui stress', () => {
  const settings: MatchSettings = {
    difficulty: 'professional', halfLengthMinutes: 1, timeOfDay: 'night', weather: 'clear', stadiumId: 'metlife',
    camera: 'tele', extraTime: false, penalties: false, controlSide: 'home',
  };

  it('mounting and unmounting matches many times leaks no listeners, frames or renderers', () => {
    const N = envInt('STRESS_MOUNTS', 150);
    const added = new Map<string, number>();
    const origAdd = window.addEventListener.bind(window);
    const origRemove = window.removeEventListener.bind(window);
    window.addEventListener = ((type: string, l: any, o?: any) => { added.set(type, (added.get(type) ?? 0) + 1); return origAdd(type, l, o); }) as any;
    window.removeEventListener = ((type: string, l: any, o?: any) => { added.set(type, (added.get(type) ?? 0) - 1); return origRemove(type, l, o); }) as any;
    const disposedBefore = (StadiumRenderer as any).disposed ?? 0;
    try {
      for (let i = 0; i < N; i++) {
        const v = render(
          <MatchView homeTeam={TEAMS[i % TEAMS.length]} awayTeam={TEAMS[(i + 7) % TEAMS.length]} matchSettings={settings}
            appSettings={{ ...DEFAULT_SETTINGS }} onExit={() => {}} onFinishMatch={() => {}} onToggleMute={() => {}} />,
        );
        frames(3 + (i % 5));
        v.unmount();
      }
    } finally {
      window.addEventListener = origAdd;
      window.removeEventListener = origRemove;
    }
    const leaked = [...added.entries()].filter(([, n]) => n > 0);
    const disposed = ((StadiumRenderer as any).disposed ?? 0) - disposedBefore;
    report('mounts', { mounts: N, leakedListeners: Object.fromEntries(leaked), pendingFrames: rafQ.size, renderersDisposed: disposed });
    expect(leaked).toEqual([]);
    expect(rafQ.size).toBe(0);
    expect(disposed).toBe(N);
  });

  it('random clicking across the whole app for a long time never shows the crash screen', async () => {
    const N = envInt('STRESS_CLICKS', 1500);
    const r = rng(31337);
    window.localStorage.removeItem(STORAGE_KEY);
    const view = render(<App />);
    await act(async () => { await new Promise((res) => setTimeout(res, 0)); });
    let crashes = 0, clicks = 0, matchesEntered = 0;
    for (let i = 0; i < N; i++) {
      const buttons = Array.from(view.container.querySelectorAll('button:not([disabled]), select')) as HTMLElement[];
      if (!buttons.length) { frames(2); continue; }
      const el = buttons[Math.floor(r() * buttons.length)];
      act(() => {
        if (el.tagName === 'SELECT') {
          const sel = el as HTMLSelectElement;
          if (sel.options.length) fireEvent.change(sel, { target: { value: sel.options[Math.floor(r() * sel.options.length)].value } });
        } else fireEvent.click(el);
      });
      clicks++;
      if (view.container.querySelector('[data-testid="match-banner"], .controls-bar, #btn-skip-replay')) {
        matchesEntered++;
        frames(2);
      }
      if (view.container.querySelector('[role="alert"]')) {
        crashes++;
        const recover = view.container.querySelector('[role="alert"] button') as HTMLElement | null;
        if (recover) act(() => { fireEvent.click(recover); });
      }
    }
    view.unmount();
    report('clicks', { clicks, crashes, framesWithMatch: matchesEntered });
    expect(crashes).toBe(0);
  });
});
