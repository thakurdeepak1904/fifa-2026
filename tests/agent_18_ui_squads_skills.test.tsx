// @vitest-environment jsdom
import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act, cleanup, within } from '@testing-library/react';

// ---- module mocks (no WebGL / WebAudio in jsdom) ----
const matchViewProps: { current: any } = { current: null };
vi.mock('../src/ui/MatchView', () => ({
  MatchView: (props: any) => {
    matchViewProps.current = props;
    return <div data-testid="match-view">{props.homeTeam.name} vs {props.awayTeam.name}</div>;
  },
}));
vi.mock('../src/audio/soundEngine', () => {
  const noop = () => {};
  return { soundEngine: new Proxy({}, { get: () => noop }) };
});

import { SkillGamesScreen } from '../src/ui/SkillGamesScreen';
import { SquadBuilderScreen } from '../src/ui/SquadBuilderScreen';
import { App } from '../src/App';
import { createDefaultSave } from '../src/modes/storage';
import { getTeamById, TEAMS } from '../src/data/teams';
import { createMatchState } from '../src/game/engine';
import type { SaveData, TeamTactics } from '../src/game/types';

// ---------------------------------------------------------------------------
// helpers
// ---------------------------------------------------------------------------
function stubCanvas() {
  const ctx = new Proxy({}, { get: () => () => {}, set: () => true });
  HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  HTMLCanvasElement.prototype.getBoundingClientRect = () =>
    ({ left: 0, top: 0, width: 800, height: 420, right: 800, bottom: 420, x: 0, y: 0, toJSON() {} }) as DOMRect;
}
const FAKE = ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'requestAnimationFrame', 'cancelAnimationFrame', 'performance', 'Date'] as const;
/** advance fake time in small chunks so React renders between interval ticks, like a real browser */
const adv = (ms: number, step = 16) => { for (let t = 0; t < ms; t += step) act(() => { vi.advanceTimersByTime(step); }); };
const status = () => (document.querySelector('.panel span') as HTMLElement).textContent || '';
const scoreVal = () => Number(document.querySelectorAll('.stat-val')[0].textContent);
const clockText = () => document.querySelectorAll('.stat-val')[1].textContent || '';
const shoot = (x: number, y: number, wait = 700) => {
  fireEvent.click(screen.getByTestId('skill-canvas'), { clientX: x, clientY: y });
  adv(wait);
};
const setRange = (idx: number, value: number) => {
  const r = document.querySelectorAll('input[type="range"]')[idx] as HTMLInputElement;
  fireEvent.change(r, { target: { value: String(value) } });
};
const zeroScores = { shooting: 0, freekick: 0, rondo: 0 };
/** aim point that is a plain goal (inside the frame, away from every target and the keeper's early path) */
const GOAL = [300, 95] as const;

// ===========================================================================
// SKILL GAMES
// ===========================================================================
describe('SkillGamesScreen', () => {
  beforeEach(() => { stubCanvas(); vi.useFakeTimers({ toFake: [...FAKE] }); });
  afterEach(() => { cleanup(); vi.useRealTimers(); vi.restoreAllMocks(); });

  it('shows personal bests from props and starts idle (clicks before Start do nothing)', () => {
    render(<SkillGamesScreen highScores={{ shooting: 1200, freekick: 300, rondo: 960 }} onUpdateHighScore={() => {}} />);
    expect(screen.getByText('1200')).toBeTruthy();
    expect(screen.getByText('300')).toBeTruthy();
    expect(screen.getByText('960')).toBeTruthy();
    expect(clockText()).toBe('30s');
    shoot(...GOAL);
    expect(scoreVal()).toBe(0);
    expect(status()).toMatch(/Click Start Drill/);
  });

  it('target drill: goal scores 100, center target bullseye scores 150 + streak bonus', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Start Drill'));
    shoot(...GOAL);
    expect(status()).toBe('Goal scored! +100 pts');
    expect(scoreVal()).toBe(100);
    shoot(400, 155);
    expect(status()).toMatch(/BULLSEYE! \+150/);
    expect(scoreVal()).toBe(300); // 100 + 150 + 50 streak bonus
  });

  it('wide shot is off target and scores nothing; clicks while ball in flight are ignored', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Start Drill'));
    fireEvent.click(screen.getByTestId('skill-canvas'), { clientX: 20, clientY: 100 });
    // second click mid-flight must not redirect the ball
    adv(50);
    fireEvent.click(screen.getByTestId('skill-canvas'), { clientX: 400, clientY: 155 });
    adv(2500);
    expect(status()).toMatch(/Off target/);
    expect(scoreVal()).toBe(0);
  });

  it('timer counts down, drill ends at 0, high score reported exactly once with final score', () => {
    const upd = vi.fn();
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} />);
    fireEvent.click(screen.getByText('Start Drill'));
    adv(5000, 100);
    expect(clockText()).toBe('25s');
    shoot(...GOAL);
    adv(26000, 100);
    expect(clockText()).toBe('0s');
    expect(status()).toBe('Drill Complete! Final Score: 100');
    expect(upd).toHaveBeenCalledTimes(1);
    expect(upd).toHaveBeenCalledWith('shooting', 100);
    expect(screen.getByText('Start Drill')).toBeTruthy();
    // after the drill, clicks are ignored
    shoot(...GOAL);
    expect(scoreVal()).toBe(100);
  });

  it('Restart resets score and clock mid-drill without saving a high score', () => {
    const upd = vi.fn();
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} />);
    fireEvent.click(screen.getByText('Start Drill'));
    shoot(...GOAL);
    expect(scoreVal()).toBe(100);
    adv(4000, 100);
    fireEvent.click(screen.getByText('Restart'));
    expect(scoreVal()).toBe(0);
    expect(clockText()).toBe('30s');
    adv(3000, 100);
    expect(clockText()).toBe('27s');
    expect(upd).not.toHaveBeenCalled();
  });

  it('switching drill mid-run resets and the new mode reports its own high score', () => {
    const upd = vi.fn();
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} />);
    fireEvent.click(screen.getByText('Start Drill'));
    shoot(...GOAL);
    fireEvent.click(screen.getByText('Free Kicks'));
    expect(scoreVal()).toBe(0);
    shoot(230, 120); // wide enough to bend past the wall
    expect(status()).not.toMatch(/Blocked|Off target/);
    const s1 = scoreVal();
    expect(s1).toBeGreaterThan(0);
    adv(31000, 100);
    expect(upd).toHaveBeenCalledTimes(1);
    expect(upd).toHaveBeenCalledWith('freekick', s1);
  });

  it('free kick: a straight shot into the wall is blocked and scores nothing', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Free Kicks'));
    shoot(400, 120);
    expect(status()).toMatch(/Blocked by the wall/);
    expect(scoreVal()).toBe(0);
  });

  it('practice mode has no clock, never ends and never reports a high score', () => {
    const upd = vi.fn();
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} />);
    fireEvent.click(screen.getByText('Practice'));
    expect(clockText()).toBe('∞');
    shoot(...GOAL);
    adv(40000, 250);
    shoot(...GOAL);
    expect(scoreVal()).toBe(200);
    expect(upd).not.toHaveBeenCalled();
  });

  it('power and curve sliders update their labels and stay finite', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    setRange(0, 1);
    setRange(1, -2);
    expect(screen.getByText('Shot Power (100%)')).toBeTruthy();
    expect(screen.getByText('Curve / Spin (-2.0)')).toBeTruthy();
    fireEvent.click(screen.getByText('Start Drill'));
    shoot(250, 100, 3000);
    expect(Number.isFinite(scoreVal())).toBe(true);
  });

  it('unmount mid-drill cancels rAF + interval (no timers left, no late callbacks)', () => {
    const upd = vi.fn();
    const { unmount } = render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} />);
    fireEvent.click(screen.getByText('Start Drill'));
    fireEvent.click(screen.getByTestId('skill-canvas'), { clientX: GOAL[0], clientY: GOAL[1] });
    adv(200);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    vi.advanceTimersByTime(40000);
    expect(upd).not.toHaveBeenCalled();
  });

  it('regression: the 300-pt corner targets can be hit (hit test runs at y<=170, corner targets sit at y=120)', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Start Drill'));
    let bullseye300 = 0;
    for (const power of [0.2, 1]) {
      setRange(0, power);
      for (let x = 190; x <= 320; x += 10) {
        for (let y = 70; y <= 160; y += 15) {
          if (performance.now() > 25000) { fireEvent.click(screen.getByText(/Restart|Start Drill/)); }
          shoot(x, y, 650);
          if (/BULLSEYE! \+300/.test(status())) bullseye300++;
        }
      }
    }
    // 280 aimed shots at/around the left corner target at 60 fps: at least one must register
    expect(bullseye300).toBeGreaterThan(0);
  });

  it('regression: a shot that hits a target but is saved must not consume the target', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Start Drill'));
    // fire at the center target until the keeper saves one
    let saved = false;
    for (let i = 0; i < 40 && !saved; i++) {
      shoot(400, 155, 120);
      adv(500);
      if (/Keeper saved/.test(status())) saved = true;
      else if (/BULLSEYE/.test(status())) { fireEvent.click(screen.getByText('Restart')); }
    }
    expect(saved).toBe(true);
    // keeper is moving; wait until it is far away and shoot the center target again
    for (let i = 0; i < 20; i++) {
      shoot(400, 155, 120);
      adv(500);
      if (!/Keeper saved/.test(status())) break;
    }
    expect(status()).toMatch(/BULLSEYE! \+150/);
  });

  it('regression: a ball still in flight at the final whistle must not change the score after it was recorded', () => {
    const upd = vi.fn();
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} />);
    fireEvent.click(screen.getByText('Start Drill'));
    adv(29900, 100);
    fireEvent.click(screen.getByTestId('skill-canvas'), { clientX: GOAL[0], clientY: GOAL[1] });
    adv(1500);
    expect(upd).toHaveBeenCalledTimes(1);
    const recorded = upd.mock.calls[0][1];
    expect(status()).toBe(`Drill Complete! Final Score: ${recorded}`);
    expect(scoreVal()).toBe(recorded);
  });

  it('regression: rondo defender can intercept passes aimed straight at it', () => {
    render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Rondo'));
    const results: string[] = [];
    for (let i = 0; i < 30; i++) { shoot(260 + ((i * 37) % 280), 160, 600); results.push(status()); }
    // 30 passes across the defender's lane: a defender that never intercepts makes the drill unloseable
    expect(results.some((r) => !/Clean pass completed/.test(r))).toBe(true);
  });

  it('regression: drill clock keeps running when the parent re-renders (onUpdateHighScore identity changes)', () => {
    const { rerender } = render(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    fireEvent.click(screen.getByText('Start Drill'));
    for (let i = 0; i < 10; i++) {
      adv(700, 100);
      // App passes an inline arrow, so every App render (toast, mute toggle, save) gives a new function
      rerender(<SkillGamesScreen highScores={zeroScores} onUpdateHighScore={() => {}} />);
    }
    expect(clockText()).toBe(`${30 - 7}s`);
  });

  it('regression: high score callback is fired once per drill under React.StrictMode (side effect inside setState updater)', () => {
    const upd = vi.fn();
    render(<React.StrictMode><SkillGamesScreen highScores={zeroScores} onUpdateHighScore={upd} /></React.StrictMode>);
    fireEvent.click(screen.getByText('Start Drill'));
    adv(31000, 100);
    expect(upd).toHaveBeenCalledTimes(1);
  });
});

// ===========================================================================
// SQUAD BUILDER
// ===========================================================================
const arg = getTeamById('arg');
const nameOf = (id: string) => arg.players.find((p) => p.id === id)!.name;
const pitchNames = () => Array.from(document.querySelectorAll('.pitch-node')).map((n) => n.children[1].textContent);
const benchButtons = () => Array.from(document.querySelectorAll('button.btn-sm')) as HTMLButtonElement[];
const selects = () => Array.from(document.querySelectorAll('select')) as HTMLSelectElement[];
// select order: 0 team, 1 formation, 2 def style, 3 att style, 4 captain, 5 pens, 6 FK, 7 corners
// NB: team data contains duplicate display names (e.g. two "L. Montiel" in ARG), so click by slot index
const clickPitch = (i: number) => fireEvent.click(document.querySelectorAll('.pitch-node')[i]);
const clickBench = (j: number) => fireEvent.click(benchButtons()[j]);
const sIdx = (id: string) => arg.startingIds.indexOf(id);

function renderBuilder(save: SaveData = createDefaultSave()) {
  const onSave = vi.fn();
  const onNotify = vi.fn();
  const utils = render(<SquadBuilderScreen save={save} onSaveSquad={onSave} onNotify={onNotify} />);
  const doSave = () => { fireEvent.click(document.getElementById('btn-save-squad')!); return onSave.mock.calls[onSave.mock.calls.length - 1]; };
  return { ...utils, onSave, onNotify, doSave };
}

describe('SquadBuilderScreen', () => {
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  it('renders Argentina default XI on the pitch and 7 subs on the bench', () => {
    renderBuilder();
    expect(pitchNames()).toEqual(arg.startingIds.map(nameOf));
    expect(benchButtons()).toHaveLength(7);
  });

  it('swapping two starters swaps their slots; saving reports the new order', () => {
    const { doSave, onNotify } = renderBuilder();
    const a = nameOf(arg.startingIds[9]);
    const b = nameOf(arg.startingIds[5]);
    clickPitch(9);
    expect(document.querySelector('.pitch-node.selected')).toBeTruthy();
    clickPitch(5);
    expect(document.querySelector('.pitch-node.selected')).toBeNull();
    expect(pitchNames()[5]).toBe(a);
    expect(pitchNames()[9]).toBe(b);
    const [teamId, , squad] = doSave();
    expect(teamId).toBe('arg');
    expect(squad.startingIds[5]).toBe(arg.startingIds[9]);
    expect(squad.startingIds[9]).toBe(arg.startingIds[5]);
    expect(onNotify).toHaveBeenCalledWith(expect.stringContaining(arg.name));
  });

  it('starter <-> bench swap works in both directions; bench <-> bench swap reorders', () => {
    const { doSave } = renderBuilder();
    const starter = nameOf(arg.startingIds[10]);
    const sub = nameOf(arg.benchIds[2]);
    clickBench(2);
    clickPitch(10);
    expect(pitchNames()[10]).toBe(sub);
    expect(benchButtons()[2].textContent).toContain(starter);
    clickBench(0);
    clickBench(2);
    expect(benchButtons()[0].textContent).toContain(starter);
    const [, , squad] = doSave();
    expect(new Set([...squad.startingIds, ...squad.benchIds])).toEqual(new Set([...arg.startingIds, ...arg.benchIds]));
    expect(squad.startingIds).toHaveLength(11);
    expect(squad.benchIds).toHaveLength(7);
  });

  it('clicking the same player twice cancels the selection', () => {
    renderBuilder();
    clickPitch(3);
    clickPitch(3);
    expect(document.querySelector('.pitch-node.selected')).toBeNull();
    expect(pitchNames()).toEqual(arg.startingIds.map(nameOf));
  });

  it('putting an outfielder in goal is allowed but heavily penalises chemistry (position penalty)', () => {
    renderBuilder();
    const chem0 = Number(document.querySelectorAll('.stat-val')[1].textContent);
    clickPitch(0);
    clickPitch(9);
    const chem1 = Number(document.querySelectorAll('.stat-val')[1].textContent);
    expect(chem1).toBeLessThan(chem0);
  });

  it('formation, styles and sliders all flow into the saved tactics', () => {
    const { doSave } = renderBuilder();
    fireEvent.change(selects()[1], { target: { value: '3-5-2' } });
    fireEvent.change(selects()[2], { target: { value: 'high-press' } });
    fireEvent.change(selects()[3], { target: { value: 'counter' } });
    setRange(0, 90); setRange(1, 25); setRange(2, 40);
    expect(document.querySelectorAll('.stat-val')[2].textContent).toBe('3-5-2');
    expect(document.querySelectorAll('.pitch-node')).toHaveLength(11);
    const [, tactics] = doSave();
    expect(tactics).toEqual({ formation: '3-5-2', defensiveStyle: 'high-press', attackingStyle: 'counter', pressing: 90, lineHeight: 25, width: 40 });
    // base team data must not be mutated
    expect(getTeamById('arg').defaultTactics.formation).toBe(arg.defaultFormation);
  });

  it('every formation renders 11 nodes with finite ratings', () => {
    renderBuilder();
    for (const f of ['4-3-3', '4-4-2', '4-2-3-1', '3-5-2', '5-3-2', '4-1-2-1-2']) {
      fireEvent.change(selects()[1], { target: { value: f } });
      expect(document.querySelectorAll('.pitch-node')).toHaveLength(11);
      const ovr = Number(document.querySelectorAll('.stat-val')[0].textContent);
      expect(Number.isFinite(ovr)).toBe(true);
    }
  });

  it('set-piece takers and captain can be chosen from starters and are saved', () => {
    const { doSave } = renderBuilder();
    const id = arg.startingIds[4];
    fireEvent.change(selects()[4], { target: { value: id } });
    fireEvent.change(selects()[5], { target: { value: id } });
    fireEvent.change(selects()[6], { target: { value: id } });
    fireEvent.change(selects()[7], { target: { value: id } });
    const [, , squad] = doSave();
    expect([squad.captainId, squad.penaltyTakerId, squad.freeKickTakerId, squad.cornerTakerId]).toEqual([id, id, id, id]);
  });

  it('switching team discards selection and loads that team; a saved squad is restored when switching back', () => {
    const save = createDefaultSave();
    const custom = { startingIds: [...arg.startingIds], benchIds: [...arg.benchIds], captainId: arg.startingIds[1], penaltyTakerId: arg.startingIds[1], freeKickTakerId: arg.startingIds[1], cornerTakerId: arg.startingIds[1] };
    [custom.startingIds[10], custom.benchIds[0]] = [custom.benchIds[0], custom.startingIds[10]];
    save.customSquads.arg = custom;
    save.customTactics.arg = { ...arg.defaultTactics, formation: '5-3-2' };
    const { doSave } = renderBuilder(save);
    expect(pitchNames()[10]).toBe(nameOf(arg.benchIds[0]));
    expect(selects()[1].value).toBe('5-3-2');
    clickPitch(3);
    const fra = getTeamById('fra');
    fireEvent.change(selects()[0], { target: { value: 'fra' } });
    expect(document.querySelector('.pitch-node.selected')).toBeNull();
    expect(pitchNames()).toEqual(fra.startingIds.map((id) => fra.players.find((p) => p.id === id)!.name));
    expect(selects()[1].value).toBe(fra.defaultTactics.formation);
    expect(doSave()[0]).toBe('fra');
    fireEvent.change(selects()[0], { target: { value: 'arg' } });
    expect(pitchNames()[10]).toBe(nameOf(arg.benchIds[0]));
    expect(selects()[4].value).toBe(arg.startingIds[1]);
  });

  it('long run: 300 random swaps across teams keep 11 unique starters + 7 bench, no NaN', () => {
    const { doSave } = renderBuilder();
    let seed = 12345;
    const rnd = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
    for (const tid of ['arg', 'bra', TEAMS[TEAMS.length - 1].id]) {
      fireEvent.change(selects()[0], { target: { value: tid } });
      const t = getTeamById(tid);
      for (let i = 0; i < 100; i++) {
        const all = [...Array.from(document.querySelectorAll('.pitch-node')), ...benchButtons()] as HTMLElement[];
        fireEvent.click(all[Math.floor(rnd() * all.length)]);
      }
      const [, , squad] = doSave();
      expect(squad.startingIds).toHaveLength(11);
      expect(squad.benchIds).toHaveLength(7);
      expect(new Set([...squad.startingIds, ...squad.benchIds]).size).toBe(18);
      expect(new Set([...squad.startingIds, ...squad.benchIds])).toEqual(new Set([...t.startingIds, ...t.benchIds]));
      document.querySelectorAll('.stat-val').forEach((el) => expect(el.textContent).not.toMatch(/NaN/));
    }
  });

  it('a corrupted saved squad (unknown player ids) does not crash the screen', () => {
    const save = createDefaultSave();
    save.customSquads.arg = { startingIds: ['ghost1', ...arg.startingIds.slice(1)], benchIds: arg.benchIds, captainId: 'ghost2', penaltyTakerId: 'x', freeKickTakerId: 'y', cornerTakerId: 'z' };
    vi.spyOn(console, 'error').mockImplementation(() => {});
    expect(() => renderBuilder(save)).not.toThrow();
    expect(document.querySelectorAll('.pitch-node')).toHaveLength(11);
  });

  it('regression: benching the penalty taker / captain must not leave them assigned (saved takers must be starters)', () => {
    const { doSave } = renderBuilder();
    const pk = arg.penaltyTakerId;
    const cap = arg.captainId;
    expect(arg.startingIds).toContain(pk);
    // sub the penalty taker and the captain off
    clickPitch(sIdx(pk));
    clickBench(0);
    clickPitch(sIdx(cap));
    clickBench(1);
    const [, , squad] = doSave();
    // UI dropdowns only offer starters, so the visible choice and the saved one must agree
    expect(selects()[5].value).toBe(squad.penaltyTakerId);
    expect(selects()[4].value).toBe(squad.captainId);
    expect(squad.startingIds).toContain(squad.penaltyTakerId);
    expect(squad.startingIds).toContain(squad.captainId);
  });
});

// ===========================================================================
// APP INTEGRATION: saved squad -> applyCustomizations -> match
// ===========================================================================
describe('App: custom squads reach matches', () => {
  beforeEach(() => { window.localStorage.clear(); matchViewProps.current = null; });
  afterEach(() => { cleanup(); vi.restoreAllMocks(); });

  const flush = async () => { await act(async () => { await Promise.resolve(); await Promise.resolve(); }); };

  it('save in Squad Builder -> persisted -> Quick Match uses custom XI, takers & tactics; opponent untouched', async () => {
    render(<App />);
    await flush();
    fireEvent.click(document.getElementById('nav-squads')!);
    const sub = arg.benchIds[0];
    const starter = arg.startingIds[10];
    clickBench(0);
    clickPitch(10);
    fireEvent.change(selects()[1], { target: { value: '4-4-2' } });
    fireEvent.change(selects()[5], { target: { value: sub } });
    setRange(0, 80);
    fireEvent.click(document.getElementById('btn-save-squad')!);
    expect(screen.getByRole('status').textContent).toContain('Saved custom squad');
    const stored = JSON.parse(window.localStorage.getItem('fifa2026_desktop_save_v1')!);
    expect(stored.customSquads.arg.startingIds[10]).toBe(sub);
    expect(stored.customTactics.arg.formation).toBe('4-4-2');

    fireEvent.click(document.getElementById('nav-home')!);
    fireEvent.click(document.getElementById('cta-quick-match')!);
    expect(screen.getByTestId('match-view')).toBeTruthy();
    const { homeTeam, awayTeam } = matchViewProps.current;
    expect(homeTeam.startingIds[10]).toBe(sub);
    expect(homeTeam.benchIds).toContain(starter);
    expect(homeTeam.penaltyTakerId).toBe(sub);
    expect(homeTeam.defaultTactics.formation).toBe('4-4-2');
    expect(homeTeam.defaultTactics.pressing).toBe(80);
    expect(awayTeam).toEqual(getTeamById('fra'));
    // the global team table is not mutated
    expect(getTeamById('arg').startingIds[10]).toBe(starter);

    // engine honours the customised team
    const st = createMatchState(homeTeam, awayTeam, matchViewProps.current.settings, 42);
    const home = st.players.filter((p) => p.team === 'home');
    expect(home.map((p) => p.data.id)).toEqual(homeTeam.startingIds);
    expect(st.homeTactics.formation).toBe('4-4-2');
  });

  it('saved squad survives an app restart (reload from storage) and is shown in the builder', async () => {
    const save = createDefaultSave();
    const s = [...arg.startingIds];
    [s[2], s[3]] = [s[3], s[2]];
    save.customSquads.arg = { startingIds: s, benchIds: [...arg.benchIds], captainId: arg.captainId, penaltyTakerId: arg.penaltyTakerId, freeKickTakerId: arg.freeKickTakerId, cornerTakerId: arg.cornerTakerId };
    save.customTactics.arg = { ...(arg.defaultTactics as TeamTactics), formation: '4-2-3-1' };
    window.localStorage.setItem('fifa2026_desktop_save_v1', JSON.stringify(save));
    render(<App />);
    await flush();
    fireEvent.click(document.getElementById('nav-squads')!);
    expect(pitchNames()[2]).toBe(nameOf(arg.startingIds[3]));
    expect(selects()[1].value).toBe('4-2-3-1');
  });

  it('skill drill high score is saved to storage via App and shown on the Home tile', async () => {
    stubCanvas();
    render(<App />);
    await flush();
    vi.useFakeTimers({ toFake: [...FAKE] });
    try {
      fireEvent.click(document.getElementById('nav-skills')!);
      fireEvent.click(screen.getByText('Start Drill'));
      shoot(...GOAL);
      adv(31000, 100);
      const stored = JSON.parse(window.localStorage.getItem('fifa2026_desktop_save_v1')!);
      expect(stored.skillHighScores.shooting).toBe(100);
      fireEvent.click(document.getElementById('nav-home')!);
      expect(screen.getByText('Best: 100 pts')).toBeTruthy();
    } finally {
      vi.useRealTimers();
    }
  });
});
