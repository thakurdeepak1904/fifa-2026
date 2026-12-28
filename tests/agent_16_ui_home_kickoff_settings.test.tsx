// @vitest-environment jsdom
/**
 * Agent 16 — UI flows: App.tsx home navigation, KickOffScreen, SettingsScreen.
 * MatchView (WebGL) is replaced with a stub that records its props.
 * soundEngine (AudioContext) is replaced with spies.
 */
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup, act, within } from '@testing-library/react';

// ---------- mocks ----------
const sound = vi.hoisted(() => ({
  applySettings: vi.fn(),
  playUiClick: vi.fn(),
  playTrophyFanfare: vi.fn(),
  playEvents: vi.fn(),
  startCrowdAmbience: vi.fn(),
  init: vi.fn(),
}));
vi.mock('../src/audio/soundEngine', () => ({ soundEngine: sound }));

const matchViewProps = vi.hoisted(() => ({ last: null as any, renders: 0 }));
vi.mock('../src/ui/MatchView', () => ({
  MatchView: (props: any) => {
    matchViewProps.last = props;
    matchViewProps.renders++;
    return (
      <div data-testid="match-view">
        <span data-testid="mv-home">{props.homeTeam.id}</span>
        <span data-testid="mv-away">{props.awayTeam.id}</span>
        <span data-testid="mv-muted">{String(props.appSettings.muted)}</span>
        <button onClick={props.onExit}>stub-exit</button>
        <button onClick={props.onToggleMute}>stub-mute</button>
        <button
          onClick={() =>
            props.onFinishMatch({
              homeTeamId: props.homeTeam.id,
              awayTeamId: props.awayTeam.id,
              homeScore: 2,
              awayScore: 1,
            })
          }
        >
          stub-finish
        </button>
      </div>
    );
  },
}));

import { App } from '../src/App';
import { KickOffScreen } from '../src/ui/KickOffScreen';
import { SettingsScreen } from '../src/ui/SettingsScreen';
import { TEAMS, resolveMatchKits } from '../src/data/teams';
import { STADIUMS } from '../src/data/stadiums';
import { createDefaultSave, DEFAULT_SETTINGS } from '../src/modes/storage';
import type { MatchSettings, SaveData } from '../src/game/types';

const STORAGE_KEY = 'fifa2026_desktop_save_v1';

// Canvas 2D stub for SkillGamesScreen (jsdom has no canvas).
const ctxProxy: any = new Proxy(function () {}, {
  get: (_t, p) => (p === 'measureText' ? () => ({ width: 10 }) : ctxProxy),
  set: () => true,
  apply: () => ctxProxy,
});

const flush = async () => {
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
};

const readStored = (): SaveData | null => {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw ? JSON.parse(raw) : null;
};

const renderApp = async () => {
  const r = render(<App />);
  await flush();
  return r;
};

const nav = (id: string) => {
  const el = document.getElementById(id);
  if (!el) throw new Error(`missing #${id}`);
  fireEvent.click(el);
};

beforeEach(() => {
  window.localStorage.clear();
  matchViewProps.last = null;
  matchViewProps.renders = 0;
  Object.values(sound).forEach((f) => f.mockClear());
  delete (window as any).fifaDesktop;
  HTMLCanvasElement.prototype.getContext = (() => ctxProxy) as any;
  vi.stubGlobal('requestAnimationFrame', () => 0);
  vi.stubGlobal('cancelAnimationFrame', () => {});
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  delete (window as any).fifaDesktop;
});

// =====================================================================
// HOME NAVIGATION
// =====================================================================
describe('App home navigation', () => {
  it('starts on the home screen with the hero and Home nav active', async () => {
    await renderApp();
    expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
    expect(document.getElementById('nav-home')!.className).toContain('active');
  });

  const screens: Array<[string, string]> = [
    ['nav-kickoff', 'Kick Off'],
    ['nav-tournament', 'World Cup 2026'],
    ['nav-career', 'Career Mode'],
    ['nav-squads', 'Squad Builder & Tactics'],
    ['nav-skills', 'Skill Games & Practice Arena'],
    ['nav-settings', 'Settings, Audio & Saves'],
  ];

  for (const [id, heading] of screens) {
    it(`nav ${id} opens "${heading}", marks itself active, and Home returns`, async () => {
      await renderApp();
      nav(id);
      expect(screen.getByRole('heading', { level: 1, name: heading })).toBeTruthy();
      expect(document.getElementById(id)!.className).toContain('active');
      expect(document.getElementById('nav-home')!.className).not.toContain('active');
      expect(sound.playUiClick).toHaveBeenCalled();
      nav('nav-home');
      expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
    });
  }

  it('can hop through every screen in sequence without crashing, then back home via the brand logo', async () => {
    await renderApp();
    for (let round = 0; round < 3; round++) {
      for (const [id, heading] of screens) {
        nav(id);
        expect(screen.getByRole('heading', { level: 1, name: heading })).toBeTruthy();
      }
    }
    fireEvent.click(screen.getByText('FIFA'));
    expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
  });

  it('home mode tiles and Kick Off Setup CTA open their screens', async () => {
    await renderApp();
    const tiles: Array<[string, string]> = [
      ['tile-tournament', 'World Cup 2026'],
      ['tile-career', 'Career Mode'],
      ['tile-squads', 'Squad Builder & Tactics'],
      ['tile-skills', 'Skill Games & Practice Arena'],
      ['cta-kickoff-setup', 'Kick Off'],
    ];
    for (const [id, heading] of tiles) {
      nav('nav-home');
      nav(id);
      expect(screen.getByRole('heading', { level: 1, name: heading })).toBeTruthy();
    }
  });

  it('Quick Match starts ARG vs FRA with saved defaults; Exit returns home without recording a result', async () => {
    await renderApp();
    nav('cta-quick-match');
    expect(screen.getByTestId('match-view')).toBeTruthy();
    expect(screen.getByTestId('mv-home').textContent).toBe('arg');
    expect(screen.getByTestId('mv-away').textContent).toBe('fra');
    const ms: MatchSettings = matchViewProps.last.matchSettings;
    expect(ms.difficulty).toBe(DEFAULT_SETTINGS.defaultDifficulty);
    expect(ms.halfLengthMinutes).toBe(DEFAULT_SETTINGS.defaultHalfLength);
    expect(ms.camera).toBe(DEFAULT_SETTINGS.defaultCamera);
    expect(matchViewProps.last.startInPenalties).toBe(false);
    fireEvent.click(screen.getByText('stub-exit'));
    expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
    expect(readStored()?.recentMatches?.length ?? 0).toBe(0);
  });

  it('finishing a kickoff match records it in recentMatches (persisted) and returns home', async () => {
    await renderApp();
    nav('cta-quick-match');
    fireEvent.click(screen.getByText('stub-finish'));
    await flush();
    expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
    const stored = readStored()!;
    expect(stored.recentMatches).toHaveLength(1);
    expect(stored.recentMatches[0]).toMatchObject({ homeTeamId: 'arg', awayTeamId: 'fra', homeScore: 2, awayScore: 1, mode: 'kickoff' });
  });

  it('home Penalty Shootout CTA starts BRA vs ESP directly in penalties', async () => {
    await renderApp();
    nav('cta-penalties');
    expect(screen.getByTestId('mv-home').textContent).toBe('bra');
    expect(screen.getByTestId('mv-away').textContent).toBe('esp');
    expect(matchViewProps.last.startInPenalties).toBe(true);
  });

  it('nav mute button toggles mute, applies it to the sound engine and persists it', async () => {
    await renderApp();
    const btn = screen.getByRole('button', { name: 'Toggle Mute' });
    fireEvent.click(btn);
    await flush();
    expect(readStored()!.settings.muted).toBe(true);
    expect(sound.applySettings).toHaveBeenLastCalledWith(expect.objectContaining({ muted: true }));
    fireEvent.click(btn);
    await flush();
    expect(readStored()!.settings.muted).toBe(false);
    expect(sound.applySettings).toHaveBeenLastCalledWith(expect.objectContaining({ muted: false }));
  });

  it('mute toggled from inside a match is persisted and reflected back into the match view', async () => {
    await renderApp();
    nav('cta-quick-match');
    expect(screen.getByTestId('mv-muted').textContent).toBe('false');
    fireEvent.click(screen.getByText('stub-mute'));
    await flush();
    expect(screen.getByTestId('mv-muted').textContent).toBe('true');
    expect(readStored()!.settings.muted).toBe(true);
  });

  it('save in localStorage is loaded on start (settings, home tile meta, best score)', async () => {
    const s = createDefaultSave();
    s.settings.muted = true;
    s.skillHighScores.rondo = 77;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    await renderApp();
    expect(screen.getByText('Best: 77 pts')).toBeTruthy();
    expect(sound.applySettings).toHaveBeenCalledWith(expect.objectContaining({ muted: true }));
  });

  it('corrupt localStorage save falls back to defaults without crashing', async () => {
    window.localStorage.setItem(STORAGE_KEY, '{not json');
    await renderApp();
    expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
    expect(screen.getByText('Best: 0 pts')).toBeTruthy();
  });
});

// =====================================================================
// KICK OFF SCREEN
// =====================================================================
const baseSettings: MatchSettings = {
  difficulty: 'professional',
  halfLengthMinutes: 2,
  timeOfDay: 'night',
  weather: 'clear',
  stadiumId: 'metlife',
  camera: 'tele',
  extraTime: true,
  penalties: true,
  controlSide: 'home',
};

const panels = () => document.querySelectorAll('.grid-match-setup > .panel');
const homePanel = () => panels()[0] as HTMLElement;
const settingsPanel = () => panels()[1] as HTMLElement;
const awayPanel = () => panels()[2] as HTMLElement;
const teamRow = (panel: HTMLElement, name: string) => {
  const rows = Array.from(panel.querySelectorAll<HTMLButtonElement>('.team-list .team-row'));
  const row = rows.find((r) => r.textContent!.startsWith(name));
  if (!row) throw new Error(`no row ${name}`);
  return row;
};
const shownTeamName = (panel: HTMLElement) => panel.querySelector('h3')!.textContent;

function renderKickoff(overrides: Partial<MatchSettings> = {}, colorblind = false) {
  const onStartMatch = vi.fn();
  const onStartPenalties = vi.fn();
  render(
    <KickOffScreen
      defaultSettings={{ ...baseSettings, ...overrides }}
      colorblindSafe={colorblind}
      onStartMatch={onStartMatch}
      onStartPenalties={onStartPenalties}
    />,
  );
  return { onStartMatch, onStartPenalties };
}

describe('KickOffScreen', () => {
  it('defaults to Argentina (home) vs France (away) and lists every team on both sides', () => {
    renderKickoff();
    expect(shownTeamName(homePanel())).toBe('Argentina');
    expect(shownTeamName(awayPanel())).toBe('France');
    expect(homePanel().querySelectorAll('.team-row')).toHaveLength(TEAMS.length);
    expect(awayPanel().querySelectorAll('.team-row')).toHaveLength(TEAMS.length);
  });

  it('every team can be picked on both sides and is passed to onStartMatch', () => {
    const { onStartMatch } = renderKickoff();
    const kick = document.getElementById('btn-launch-kickoff')!;
    for (let i = 0; i < TEAMS.length; i++) {
      const h = TEAMS[i];
      const a = TEAMS[(i + 7) % TEAMS.length];
      fireEvent.click(teamRow(homePanel(), h.name));
      fireEvent.click(teamRow(awayPanel(), a.name));
      expect(shownTeamName(homePanel())).toBe(h.name);
      expect(shownTeamName(awayPanel())).toBe(a.name);
      expect(teamRow(homePanel(), h.name).className).toContain('selected');
      fireEvent.click(kick);
      const [home, away] = onStartMatch.mock.calls.at(-1)!;
      expect(home.id).toBe(h.id);
      expect(away.id).toBe(a.id);
    }
  });

  it('same team on both sides: match can start and the resolved kits are still distinguishable', () => {
    const { onStartMatch } = renderKickoff();
    for (const t of TEAMS) {
      fireEvent.click(teamRow(homePanel(), t.name));
      fireEvent.click(teamRow(awayPanel(), t.name));
      fireEvent.click(document.getElementById('btn-launch-kickoff')!);
      const [home, away] = onStartMatch.mock.calls.at(-1)!;
      expect(home.id).toBe(t.id);
      expect(away.id).toBe(t.id);
      const kits = resolveMatchKits(home, away, false);
      expect(kits.homeKit.primary.toLowerCase()).not.toBe(kits.awayKit.primary.toLowerCase());
    }
  });

  it('same team on both sides goes all the way into a (stub) match from the App', async () => {
    await renderApp();
    nav('nav-kickoff');
    fireEvent.click(teamRow(awayPanel(), 'Argentina'));
    fireEvent.click(document.getElementById('btn-launch-kickoff')!);
    expect(screen.getByTestId('mv-home').textContent).toBe('arg');
    expect(screen.getByTestId('mv-away').textContent).toBe('arg');
  });

  it('Nations / Clubs / All filters restrict each list independently', () => {
    renderKickoff();
    const btn = (panel: HTMLElement, label: string) => within(panel).getByRole('button', { name: label });
    fireEvent.click(btn(homePanel(), 'Nations'));
    const nations = TEAMS.filter((t) => t.category === 'national').length;
    const clubs = TEAMS.filter((t) => t.category === 'club').length;
    expect(nations).toBeGreaterThan(0);
    expect(clubs).toBeGreaterThan(0);
    expect(homePanel().querySelectorAll('.team-row')).toHaveLength(nations);
    expect(awayPanel().querySelectorAll('.team-row')).toHaveLength(TEAMS.length);
    fireEvent.click(btn(awayPanel(), 'Clubs'));
    expect(awayPanel().querySelectorAll('.team-row')).toHaveLength(clubs);
    fireEvent.click(btn(homePanel(), 'All'));
    expect(homePanel().querySelectorAll('.team-row')).toHaveLength(TEAMS.length);
  });

  it('search is case-insensitive; a no-match search keeps the current pick and still starts', () => {
    const { onStartMatch } = renderKickoff();
    const input = within(homePanel()).getByPlaceholderText('Search home team...');
    fireEvent.change(input, { target: { value: 'BRAZ' } });
    const rows = homePanel().querySelectorAll('.team-row');
    expect(rows).toHaveLength(1);
    expect(rows[0].textContent).toContain('Brazil');
    fireEvent.change(input, { target: { value: 'zzzz-no-team' } });
    expect(homePanel().querySelectorAll('.team-row')).toHaveLength(0);
    expect(shownTeamName(homePanel())).toBe('Argentina');
    fireEvent.click(document.getElementById('btn-launch-kickoff')!);
    expect(onStartMatch.mock.calls[0][0].id).toBe('arg');
  });

  it('initial match settings come from the defaults passed in', () => {
    renderKickoff({ difficulty: 'legendary', halfLengthMinutes: 6, camera: 'tactical' });
    const selects = settingsPanel().querySelectorAll('select');
    expect((selects[0] as HTMLSelectElement).value).toBe('legendary');
    expect((selects[1] as HTMLSelectElement).value).toBe('6');
    expect((selects[5] as HTMLSelectElement).value).toBe('tactical');
  });

  it('every option of every match-settings picker reaches onStartMatch with the correct type', () => {
    const { onStartMatch } = renderKickoff();
    const selects = Array.from(settingsPanel().querySelectorAll('select')) as HTMLSelectElement[];
    const keys: Array<keyof MatchSettings> = ['difficulty', 'halfLengthMinutes', 'stadiumId', 'timeOfDay', 'weather', 'camera', 'controlSide'];
    expect(selects).toHaveLength(keys.length);
    expect(selects[2].options).toHaveLength(STADIUMS.length);
    selects.forEach((sel, idx) => {
      const key = keys[idx];
      for (const opt of Array.from(sel.options)) {
        fireEvent.change(sel, { target: { value: opt.value } });
        fireEvent.click(document.getElementById('btn-launch-kickoff')!);
        const s: MatchSettings = onStartMatch.mock.calls.at(-1)![2];
        if (key === 'halfLengthMinutes') {
          expect(s.halfLengthMinutes).toBe(Number(opt.value));
          expect(typeof s.halfLengthMinutes).toBe('number');
        } else {
          expect(s[key]).toBe(opt.value);
        }
      }
    });
  });

  it('extra-time and penalty checkboxes toggle the settings, and changes accumulate', () => {
    const { onStartMatch } = renderKickoff();
    const boxes = settingsPanel().querySelectorAll('input[type=checkbox]');
    fireEvent.change(settingsPanel().querySelectorAll('select')[4], { target: { value: 'snow' } });
    fireEvent.click(boxes[0]);
    fireEvent.click(boxes[1]);
    fireEvent.click(document.getElementById('btn-launch-kickoff')!);
    const s: MatchSettings = onStartMatch.mock.calls[0][2];
    expect(s).toMatchObject({ extraTime: false, penalties: false, weather: 'snow' });
  });

  it('Penalty Shootout button uses the currently selected teams and settings', () => {
    const { onStartPenalties, onStartMatch } = renderKickoff();
    fireEvent.click(teamRow(homePanel(), 'Brazil'));
    fireEvent.click(teamRow(awayPanel(), 'Spain'));
    fireEvent.click(document.getElementById('btn-quick-penalties')!);
    expect(onStartMatch).not.toHaveBeenCalled();
    const [h, a] = onStartPenalties.mock.calls[0];
    expect([h.id, a.id]).toEqual(['bra', 'esp']);
  });

  it('Randomize never picks the same team for both sides, even when RNG repeats', () => {
    renderKickoff();
    const spy = vi.spyOn(Math, 'random');
    try {
      for (let i = 0; i < TEAMS.length; i++) {
        const v = (i + 0.5) / TEAMS.length;
        spy.mockReturnValueOnce(v).mockReturnValueOnce(v);
        fireEvent.click(document.getElementById('btn-random-teams')!);
        expect(shownTeamName(homePanel())).not.toBe(shownTeamName(awayPanel()));
      }
    } finally {
      spy.mockRestore();
    }
  });

  it('kick off from the App passes the saved custom squad for the chosen team', async () => {
    const s = createDefaultSave();
    const arg = TEAMS.find((t) => t.id === 'arg')!;
    const swapped = [...arg.startingIds];
    const bench0 = arg.benchIds[0];
    swapped[10] = bench0;
    s.customSquads = { arg: { startingIds: swapped, benchIds: [arg.startingIds[10], ...arg.benchIds.slice(1)] } } as any;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    await renderApp();
    nav('nav-kickoff');
    fireEvent.click(document.getElementById('btn-launch-kickoff')!);
    expect(matchViewProps.last.homeTeam.startingIds).toEqual(swapped);
  });
});

// =====================================================================
// SETTINGS SCREEN (through the App, so persistence/application is real)
// =====================================================================
const ranges = () => Array.from(document.querySelectorAll<HTMLInputElement>('input[type=range]'));
const settingsSelects = () => Array.from(document.querySelectorAll<HTMLSelectElement>('select'));
const textarea = () => document.querySelector('textarea') as HTMLTextAreaElement;

describe('SettingsScreen via App', () => {
  it('volume sliders update the label, the sound engine and the stored save', async () => {
    await renderApp();
    nav('nav-settings');
    const [master, crowd, sfx] = ranges();
    fireEvent.change(master, { target: { value: '33' } });
    fireEvent.change(crowd, { target: { value: '0' } });
    fireEvent.change(sfx, { target: { value: '100' } });
    await flush();
    expect(screen.getByText('Master Volume (33%)')).toBeTruthy();
    expect(screen.getByText('Stadium Crowd Ambience (0%)')).toBeTruthy();
    expect(sound.applySettings).toHaveBeenLastCalledWith(expect.objectContaining({ masterVolume: 33, crowdVolume: 0, sfxVolume: 100 }));
    expect(readStored()!.settings).toMatchObject({ masterVolume: 33, crowdVolume: 0, sfxVolume: 100 });
  });

  it('settings survive an app restart (re-mount loads from storage)', async () => {
    const first = await renderApp();
    nav('nav-settings');
    fireEvent.change(ranges()[0], { target: { value: '12' } });
    fireEvent.click(screen.getByText('Show Pitch Radar Minimap').querySelector('input') ?? screen.getAllByRole('checkbox')[0]);
    await flush();
    first.unmount();
    await renderApp();
    nav('nav-settings');
    expect(ranges()[0].value).toBe('12');
    expect((screen.getAllByRole('checkbox')[0] as HTMLInputElement).checked).toBe(false);
  });

  it('settings Mute button toggles its label and the header icon state, persisted', async () => {
    await renderApp();
    nav('nav-settings');
    fireEvent.click(screen.getByRole('button', { name: /Mute Audio/ }));
    await flush();
    expect(screen.getByRole('button', { name: /Unmute Audio/ })).toBeTruthy();
    expect(readStored()!.settings.muted).toBe(true);
    // header toggle unmutes; settings label follows
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Mute' }));
    await flush();
    expect(screen.getByRole('button', { name: /^Mute Audio/ })).toBeTruthy();
  });

  it('every display/accessibility checkbox persists', async () => {
    await renderApp();
    nav('nav-settings');
    const keys = ['showRadar', 'showControlsHint', 'showCommentary', 'colorblindSafeKits'] as const;
    const boxes = screen.getAllByRole('checkbox');
    expect(boxes).toHaveLength(4);
    boxes.forEach((b) => fireEvent.click(b));
    await flush();
    const st = readStored()!.settings;
    for (const k of keys) expect(st[k]).toBe(!DEFAULT_SETTINGS[k]);
  });

  it('every gameplay-default option persists and the defaults apply to Kick Off and Quick Match', async () => {
    await renderApp();
    nav('nav-settings');
    // selects order: difficulty, half length, camera, graphics, control scheme, assist
    const sel = settingsSelects();
    expect(sel).toHaveLength(6);
    const fields = ['defaultDifficulty', 'defaultHalfLength', 'defaultCamera', 'graphicsQuality', 'controlScheme', 'assistLevel'] as const;
    sel.forEach((s, i) => {
      for (const o of Array.from(s.options)) {
        fireEvent.change(settingsSelects()[i], { target: { value: o.value } });
        const stored = readStored();
        // persistence is synchronous for localStorage
        const v = stored!.settings[fields[i]];
        expect(String(v)).toBe(o.value);
        if (fields[i] === 'defaultHalfLength') expect(typeof v).toBe('number');
      }
    });
    // choose a specific combo
    fireEvent.change(settingsSelects()[0], { target: { value: 'legendary' } });
    fireEvent.change(settingsSelects()[1], { target: { value: '6' } });
    fireEvent.change(settingsSelects()[2], { target: { value: 'pro' } });
    fireEvent.change(settingsSelects()[3], { target: { value: 'low' } });
    nav('nav-kickoff');
    const ks = Array.from(settingsPanel().querySelectorAll('select')) as HTMLSelectElement[];
    expect(ks[0].value).toBe('legendary');
    expect(ks[1].value).toBe('6');
    expect(ks[5].value).toBe('pro');
    nav('nav-home');
    nav('cta-quick-match');
    expect(matchViewProps.last.matchSettings).toMatchObject({ difficulty: 'legendary', halfLengthMinutes: 6, camera: 'pro' });
    expect(matchViewProps.last.appSettings.graphicsQuality).toBe('low');
  });

  it('Export fills the textarea with the current save and shows a toast', async () => {
    await renderApp();
    nav('nav-settings');
    fireEvent.click(screen.getByRole('button', { name: /Export Save JSON/ }));
    const parsed = JSON.parse(textarea().value);
    expect(parsed.settings).toMatchObject(DEFAULT_SETTINGS);
    expect(screen.getByRole('status').textContent).toBe('Exported save JSON into box below.');
  });

  it('Import of invalid JSON shows an error toast and changes nothing', async () => {
    await renderApp();
    nav('nav-settings');
    fireEvent.change(textarea(), { target: { value: '{oops' } });
    fireEvent.click(screen.getByRole('button', { name: /Import Save JSON/ }));
    expect(screen.getByRole('status').textContent).toMatch(/^Invalid JSON/);
    fireEvent.change(textarea(), { target: { value: '[1,2]' } });
    fireEvent.click(screen.getByRole('button', { name: /Import Save JSON/ }));
    expect(screen.getByRole('status').textContent).toBe('JSON root must be a save object.');
    expect(readStored()).toBeNull();
  });

  it('Export → edit → Import round-trip applies the imported settings and sanitises bad values', async () => {
    await renderApp();
    nav('nav-settings');
    fireEvent.click(screen.getByRole('button', { name: /Export Save JSON/ }));
    const obj = JSON.parse(textarea().value);
    obj.settings.masterVolume = 250; // out of range → clamp
    obj.settings.defaultDifficulty = 'god-mode'; // invalid → default
    obj.settings.muted = true;
    obj.skillHighScores.shooting = 42;
    fireEvent.change(textarea(), { target: { value: JSON.stringify(obj) } });
    fireEvent.click(screen.getByRole('button', { name: /Import Save JSON/ }));
    await flush();
    expect(screen.getByRole('status').textContent).toBe('Save imported successfully!');
    expect(screen.getByText('Master Volume (100%)')).toBeTruthy();
    expect(settingsSelects()[0].value).toBe('professional');
    expect(sound.applySettings).toHaveBeenLastCalledWith(expect.objectContaining({ muted: true, masterVolume: 100 }));
    expect(readStored()!.skillHighScores.shooting).toBe(42);
  });

  it('Reset All Data restores defaults, clears storage, and wipes progress shown on home', async () => {
    const s = createDefaultSave();
    s.settings.masterVolume = 5;
    s.skillHighScores.freekick = 99;
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(s));
    const first = await renderApp();
    expect(screen.getByText('Best: 99 pts')).toBeTruthy();
    nav('nav-settings');
    expect(screen.getByText('Master Volume (5%)')).toBeTruthy();
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true); // Reset All Data now asks for confirmation (17-3)
    fireEvent.click(screen.getByRole('button', { name: /Reset All Data/ }));
    await flush();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    confirmSpy.mockRestore();
    expect(screen.getByText(`Master Volume (${DEFAULT_SETTINGS.masterVolume}%)`)).toBeTruthy();
    expect(screen.getByRole('status').textContent).toBe('All saved data reset to defaults.');
    expect(sound.applySettings).toHaveBeenLastCalledWith(expect.objectContaining({ masterVolume: DEFAULT_SETTINGS.masterVolume }));
    expect(readStored()).toBeNull();
    nav('nav-home');
    expect(screen.getByText('Best: 0 pts')).toBeTruthy();
    first.unmount();
    await renderApp();
    expect(screen.getByText('Best: 0 pts')).toBeTruthy();
  });

  it('toast disappears after ~3.2 s', async () => {
    await renderApp();
    vi.useFakeTimers();
    nav('nav-settings');
    fireEvent.click(screen.getByRole('button', { name: /Export Save JSON/ }));
    expect(screen.getByRole('status')).toBeTruthy();
    act(() => { vi.advanceTimersByTime(3300); });
    expect(screen.queryByRole('status')).toBeNull();
  });

  it('BUG: a repeated identical toast is cut short by the previous toast\'s timer', async () => {
    await renderApp();
    vi.useFakeTimers();
    nav('nav-settings');
    const exportBtn = screen.getByRole('button', { name: /Export Save JSON/ });
    fireEvent.click(exportBtn);
    act(() => { vi.advanceTimersByTime(2500); });
    fireEvent.click(exportBtn); // same message again
    act(() => { vi.advanceTimersByTime(1000); }); // 1 s after the 2nd toast
    // The second toast should still be visible for its full ~3.2 s.
    expect(screen.queryByRole('status')).not.toBeNull();
  });

  it('standalone SettingsScreen: changing a field calls onUpdateSettings with the whole merged object', () => {
    const save = createDefaultSave();
    const onUpdate = vi.fn();
    render(<SettingsScreen save={save} onUpdateSettings={onUpdate} onImportSave={vi.fn()} onResetAll={vi.fn()} onNotify={vi.fn()} />);
    fireEvent.change(ranges()[2], { target: { value: '7' } });
    expect(onUpdate).toHaveBeenCalledWith({ ...DEFAULT_SETTINGS, sfxVolume: 7 });
    expect(screen.getByText(/No gamepad detected/)).toBeTruthy();
  });
});

// =====================================================================
// DESKTOP (Electron) MENU ACTIONS — window.fifaDesktop stub
// =====================================================================
function installDesktop(saved: SaveData | null, opts: { delayLoad?: boolean } = {}) {
  let menuCb: ((a: string) => void) | null = null;
  let resolveLoad: ((v: unknown) => void) | null = null;
  const writes: SaveData[] = [];
  const api = {
    isDesktop: true,
    loadSave: vi.fn(() =>
      opts.delayLoad ? new Promise((r) => { resolveLoad = r; }) : Promise.resolve(saved),
    ),
    writeSave: vi.fn(async (d: SaveData) => { writes.push(d); return { ok: true }; }),
    clearSave: vi.fn(async () => ({ ok: true })),
    getSavePath: vi.fn(async () => '/home/u/.config/fifa/save.json'),
    getAppInfo: vi.fn(),
    toggleFullscreen: vi.fn(async () => true),
    quit: vi.fn(),
    onMenuAction: vi.fn((cb: (a: string) => void) => { menuCb = cb; return () => { menuCb = null; }; }),
  };
  (window as any).fifaDesktop = api;
  return {
    api,
    writes,
    fire: (a: string) => act(() => { menuCb!(a); }),
    resolveLoad: (v: unknown) => resolveLoad!(v),
  };
}

describe('Desktop menu actions', () => {
  it('menu navigation actions switch screens; settings shows the desktop save path', async () => {
    const d = installDesktop(createDefaultSave());
    await renderApp();
    expect(screen.getByText('Desktop App')).toBeTruthy();
    d.fire('kickoff');
    expect(screen.getByRole('heading', { level: 1, name: 'Kick Off' })).toBeTruthy();
    d.fire('settings');
    await flush();
    expect(screen.getByText('/home/u/.config/fifa/save.json')).toBeTruthy();
    d.fire('home');
    expect(screen.getByText('Own Every Moment on the Pitch')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Toggle Fullscreen' })).toBeTruthy();
  });

  it('menu Mute toggles and writes the save via the desktop bridge', async () => {
    const d = installDesktop(createDefaultSave());
    await renderApp();
    d.fire('mute');
    await flush();
    expect(d.writes.at(-1)!.settings.muted).toBe(true);
  });

  it('Reset All Data on desktop calls the bridge clearSave', async () => {
    const d = installDesktop(createDefaultSave());
    await renderApp();
    nav('nav-settings');
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true); // Reset All Data now asks for confirmation (17-3)
    fireEvent.click(screen.getByRole('button', { name: /Reset All Data/ }));
    await flush();
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    confirmSpy.mockRestore();
    expect(d.api.clearSave).toHaveBeenCalled();
  });

  it('BUG: menu "Penalty Shootout" ignores the saved default difficulty (stale closure)', async () => {
    const s = createDefaultSave();
    s.settings.defaultDifficulty = 'legendary';
    const d = installDesktop(s);
    await renderApp();
    d.fire('penalties');
    expect(screen.getByTestId('match-view')).toBeTruthy();
    expect(matchViewProps.last.startInPenalties).toBe(true);
    expect(matchViewProps.last.matchSettings.difficulty).toBe('legendary');
  });

  it('BUG: menu "Pause / Resume" and "Cycle Camera" actions are not handled by anything', async () => {
    const d = installDesktop(createDefaultSave());
    await renderApp();
    nav('cta-quick-match');
    // The preload whitelists 'pause' and 'camera' and the menu sends them, but App's
    // handler (the only onMenuAction subscriber) has no branch for them, and MatchView
    // never receives them. The match view should be told (e.g. via a prop / event).
    // Accept either delivery route: MatchView re-rendered with new info, or the
    // equivalent P / C key reaching the window-level InputManager.
    const keys: string[] = [];
    const onKey = (e: KeyboardEvent) => keys.push(e.code);
    window.addEventListener('keydown', onKey);
    const before = matchViewProps.renders;
    d.fire('pause');
    const afterPause = matchViewProps.renders;
    d.fire('camera');
    window.removeEventListener('keydown', onKey);
    expect(afterPause > before || keys.includes('KeyP')).toBe(true);
    expect(matchViewProps.renders > afterPause || keys.includes('KeyC')).toBe(true);
  });

  it('BUG: a setting changed before the desktop save finishes loading overwrites the save file with defaults', async () => {
    const s = createDefaultSave();
    s.skillHighScores.shooting = 500;
    const d = installDesktop(null, { delayLoad: true });
    await renderApp();
    // user (or Ctrl+Shift+M) toggles mute while the save is still loading
    fireEvent.click(screen.getByRole('button', { name: 'Toggle Mute' }));
    await flush();
    d.resolveLoad(s);
    await flush();
    // No write should have replaced the player's progress with an empty default save.
    for (const w of d.writes) expect(w.skillHighScores.shooting).toBe(500);
  });
});

// =====================================================================
// KEYBOARD / ACCESSIBILITY
// =====================================================================
describe('Keyboard access & accessible names', () => {
  it('all top-nav entries, CTAs, tiles and kickoff team rows are native, focusable buttons', async () => {
    await renderApp();
    const ids = ['nav-home', 'nav-kickoff', 'nav-tournament', 'nav-career', 'nav-squads', 'nav-skills', 'nav-settings',
      'cta-quick-match', 'cta-kickoff-setup', 'cta-penalties', 'tile-tournament', 'tile-career', 'tile-squads', 'tile-skills'];
    for (const id of ids) {
      const el = document.getElementById(id)!;
      expect(el.tagName).toBe('BUTTON');
      el.focus();
      expect(document.activeElement).toBe(el);
    }
    nav('nav-kickoff');
    homePanel().querySelectorAll('.team-row').forEach((r) => expect(r.tagName).toBe('BUTTON'));
  });

  it('BUG: brand logo (go home) is a click-only <div>, unreachable by keyboard', async () => {
    await renderApp();
    const brand = screen.getByText('FIFA').parentElement!;
    const keyboardReachable = brand.tagName === 'BUTTON' || brand.tagName === 'A' || brand.tabIndex >= 0;
    expect(keyboardReachable).toBe(true);
  });

  it('regression: Settings form controls have no accessible name (labels not associated)', async () => {
    await renderApp();
    nav('nav-settings');
    expect(() => screen.getByLabelText(/Master Volume/)).not.toThrow();
    expect(() => screen.getByLabelText('Default Difficulty')).not.toThrow();
  });

  it('regression: Kick Off match-setting selects have no accessible name (labels not associated)', async () => {
    renderKickoff();
    expect(() => screen.getByLabelText('Difficulty')).not.toThrow();
    expect(() => screen.getByLabelText('Half Length')).not.toThrow();
  });
});
