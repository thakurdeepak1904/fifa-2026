// @vitest-environment jsdom
/**
 * Tester 17 — UI flows of TournamentScreen / CareerScreen and how App.tsx starts their
 * matches and applies results (play, simulate, finish, abandon, start over).
 *
 * MatchView is replaced by a lightweight mock (unless globalThis.__REAL_MATCHVIEW__ is set),
 * which records the props App passed and exposes buttons to fire onFinishMatch / onExit.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, within } from '@testing-library/react';
import type { MatchResultSummary, MatchSettings, SaveData, TeamData, TeamMatchStats } from '../src/game/types';

// ---------------------------------------------------------------------------------------------
// Mocks
// ---------------------------------------------------------------------------------------------
vi.mock('../src/audio/soundEngine', () => {
  const fns: Record<string, ReturnType<typeof vi.fn>> = {};
  const soundEngine = new Proxy(
    {},
    {
      get: (_t, key: string) => {
        if (!fns[key]) fns[key] = vi.fn();
        return fns[key];
      },
    },
  );
  return { soundEngine };
});

vi.mock('../src/render/StadiumRenderer', () => ({
  StadiumRenderer: class {
    resize() {}
    syncAndRender() {}
    dispose() {}
  },
}));

vi.mock('../src/game/engine', async () => {
  const actual = await vi.importActual<typeof import('../src/game/engine')>('../src/game/engine');
  return {
    ...actual,
    createMatchState: (...args: Parameters<typeof actual.createMatchState>) => {
      const s = actual.createMatchState(...args);
      const g = globalThis as unknown as { __FORCE_FULLTIME__?: { home: number; away: number } };
      if (g.__FORCE_FULLTIME__) {
        s.phase = 'fulltime';
        s.homeScore = g.__FORCE_FULLTIME__.home;
        s.awayScore = g.__FORCE_FULLTIME__.away;
      }
      return s;
    },
  };
});

interface MockMatchProps {
  homeTeam: TeamData;
  awayTeam: TeamData;
  matchSettings: MatchSettings;
  onExit: () => void;
  onFinishMatch: (s: MatchResultSummary) => void;
}
const mvCalls: MockMatchProps[] = [];

vi.mock('../src/ui/MatchView', async () => {
  const actual = await vi.importActual<typeof import('../src/ui/MatchView')>('../src/ui/MatchView');
  const MatchView: React.FC<MockMatchProps> = (props) => {
    if ((globalThis as unknown as { __REAL_MATCHVIEW__?: boolean }).__REAL_MATCHVIEW__) {
      const Real = actual.MatchView as unknown as React.FC<MockMatchProps>;
      return <Real {...props} />;
    }
    mvCalls.push(props);
    return (
      <div data-testid="mock-match">
        <span data-testid="mock-home">{props.homeTeam.id}</span>
        <span data-testid="mock-away">{props.awayTeam.id}</span>
      </div>
    );
  };
  return { MatchView };
});

// Imports after mocks
import { App } from '../src/App';
import { TournamentScreen } from '../src/ui/TournamentScreen';
import { CareerScreen } from '../src/ui/CareerScreen';
import { NATIONAL_TEAMS, CLUB_TEAMS, getTeamById } from '../src/data/teams';
import { createTournament, getNextUserTournamentMatch, simulateAllPendingInStage } from '../src/modes/tournament';
import { createCareer } from '../src/modes/career';
import type { CareerState, TournamentState } from '../src/game/types';

const STORAGE_KEY = 'fifa2026_desktop_save_v1';

// ---------------------------------------------------------------------------------------------
// Determinism helpers
// ---------------------------------------------------------------------------------------------
function seedMathRandom(seed = 12345) {
  let s = seed >>> 0;
  vi.spyOn(Math, 'random').mockImplementation(() => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  });
}

beforeEach(() => {
  seedMathRandom();
  window.localStorage.clear();
  mvCalls.length = 0;
  delete (globalThis as Record<string, unknown>).__REAL_MATCHVIEW__;
  delete (globalThis as Record<string, unknown>).__FORCE_FULLTIME__;
});
afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  delete (globalThis as Record<string, unknown>).__REAL_MATCHVIEW__;
  delete (globalThis as Record<string, unknown>).__FORCE_FULLTIME__;
});

function emptyStats(): TeamMatchStats {
  return {
    possessionTime: 0, shots: 0, shotsOnTarget: 0, xg: 0, passesAttempted: 0, passesCompleted: 0,
    tackles: 0, fouls: 0, yellowCards: 0, redCards: 0, corners: 0, offsides: 0, saves: 0,
  } as unknown as TeamMatchStats;
}

function makeSummary(
  homeTeamId: string,
  awayTeamId: string,
  homeScore: number,
  awayScore: number,
  extra: Partial<MatchResultSummary> = {},
): MatchResultSummary {
  const scorers: MatchResultSummary['scorers'] = [];
  for (let i = 0; i < homeScore; i++) scorers.push({ team: 'home', playerId: `${homeTeamId}_scorer`, playerName: 'Home Striker', minute: 10 + i });
  for (let i = 0; i < awayScore; i++) scorers.push({ team: 'away', playerId: `${awayTeamId}_scorer`, playerName: 'Away Striker', minute: 50 + i });
  return {
    homeTeamId,
    awayTeamId,
    homeScore,
    awayScore,
    winner: homeScore > awayScore ? 'home' : awayScore > homeScore ? 'away' : 'draw',
    scorers,
    stats: { home: emptyStats(), away: emptyStats() },
    motmPlayerId: '',
    motmName: 'Someone',
    motmRating: 7,
    playerRatings: [],
    ...extra,
  };
}

function storedSave(): SaveData | null {
  const raw = window.localStorage.getItem(STORAGE_KEY);
  return raw ? (JSON.parse(raw) as SaveData) : null;
}

function preloadSave(patch: Partial<SaveData>) {
  const base: SaveData = {
    version: 1,
    updatedAt: new Date().toISOString(),
    settings: {
      masterVolume: 80, crowdVolume: 65, sfxVolume: 85, muted: false, defaultDifficulty: 'professional',
      defaultHalfLength: 2, defaultCamera: 'tele', controlScheme: 'wasd', assistLevel: 'assisted',
      graphicsQuality: 'high', showRadar: true, showControlsHint: true, showCommentary: true, colorblindSafeKits: false,
    },
    tournament: null,
    career: null,
    customTactics: {},
    customSquads: {},
    skillHighScores: { shooting: 0, freekick: 0, rondo: 0 },
    recentMatches: [],
    ...patch,
  };
  window.localStorage.setItem(STORAGE_KEY, JSON.stringify(base));
}

async function renderApp() {
  const utils = render(<App />);
  // let loadSaveData() resolve
  await act(async () => {
    await Promise.resolve();
    await Promise.resolve();
  });
  return utils;
}

function lastMatchProps(): MockMatchProps {
  expect(mvCalls.length).toBeGreaterThan(0);
  return mvCalls[mvCalls.length - 1];
}

/** Finish the currently mocked match with the user winning `uScore`-`oScore`. */
function finishMockMatchUserWins(userTeamId: string, uScore = 2, oScore = 0) {
  const p = lastMatchProps();
  const userHome = p.homeTeam.id === userTeamId;
  const summary = userHome
    ? makeSummary(p.homeTeam.id, p.awayTeam.id, uScore, oScore)
    : makeSummary(p.homeTeam.id, p.awayTeam.id, oScore, uScore);
  act(() => p.onFinishMatch(summary));
}

// Stateful harnesses for standalone screens
function TournamentHarness({ initial, onState }: { initial: TournamentState | null; onState?: (t: TournamentState | null) => void }) {
  const [t, setT] = React.useState<TournamentState | null>(initial);
  const played = React.useRef<string[]>([]);
  return (
    <TournamentScreen
      tournament={t}
      onUpdateTournament={(n) => {
        setT(n);
        onState?.(n);
      }}
      onPlayMatch={(m) => played.current.push(m.id)}
    />
  );
}

function CareerHarness({ initial, onState, onNotify }: { initial: CareerState | null; onState?: (c: CareerState | null) => void; onNotify?: (m: string) => void }) {
  const [c, setC] = React.useState<CareerState | null>(initial);
  return (
    <CareerScreen
      career={c}
      onUpdateCareer={(n) => {
        setC(n);
        onState?.(n);
      }}
      onPlayFixture={() => {}}
      onNotify={onNotify || (() => {})}
    />
  );
}

const STAGE_SIM_BTN = () => document.getElementById('btn-sim-stage-wc') as HTMLButtonElement | null;
const SIM_OTHERS_BTN = () => document.getElementById('btn-sim-others-wc') as HTMLButtonElement | null;

// =============================================================================================
// Tournament screen
// =============================================================================================
describe('TournamentScreen — setup & start over', () => {
  it('setup lists every national team (and no clubs) and starts a 32-team tournament for the chosen nation', () => {
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={null} onState={(t) => (latest = t)} />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    const optionValues = Array.from(select.options).map((o) => o.value);
    expect(optionValues.sort()).toEqual(NATIONAL_TEAMS.map((t) => t.id).sort());
    for (const c of CLUB_TEAMS) expect(optionValues).not.toContain(c.id);

    fireEvent.change(select, { target: { value: 'bra' } });
    fireEvent.click(screen.getByText(/32 Teams/));
    fireEvent.click(document.getElementById('btn-create-tournament')!);

    expect(latest).not.toBeNull();
    const t = latest as unknown as TournamentState;
    expect(t.userTeamId).toBe('bra');
    expect(t.format).toBe(32);
    expect(new Set(t.teamIds).size).toBe(32);
    expect(Object.keys(t.groups)).toHaveLength(8);
    expect(screen.getByText(/Managing Brazil/)).toBeTruthy();
    expect(screen.getByText('Group Stage')).toBeTruthy();
    expect(screen.getAllByText(/^Group [A-H]$/)).toHaveLength(8);
  });

  it('a user nation outside the top 16 still gets into a 16-team tournament', () => {
    const weakest = [...NATIONAL_TEAMS].sort((a, b) => a.ovr - b.ovr)[0];
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={null} onState={(t) => (latest = t)} />);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: weakest.id } });
    fireEvent.click(document.getElementById('btn-create-tournament')!);
    const t = latest as unknown as TournamentState;
    expect(t.teamIds).toContain(weakest.id);
    expect(t.teamIds).toHaveLength(16);
    expect(screen.getByText(new RegExp(`${getTeamById(weakest.id).name} vs|vs ${getTeamById(weakest.id).name}`))).toBeTruthy();
  });

  it('"New Tournament" returns to the setup screen', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true); // 17-3: wipe now asks for confirmation
    render(<TournamentHarness initial={createTournament('arg', 16, 7)} />);
    fireEvent.click(screen.getByText(/New Tournament/));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(document.getElementById('btn-create-tournament')).toBeTruthy();
    confirmSpy.mockRestore();
  });

  it('regression: a single click on "New Tournament" must not instantly wipe a tournament in progress (no confirmation)', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    let latest: TournamentState | null | undefined;
    const t0 = simulateAllPendingInStage(createTournament('arg', 16, 7)); // progress: whole group stage played
    render(<TournamentHarness initial={t0} onState={(t) => (latest = t)} />);
    fireEvent.click(screen.getByText(/New Tournament/));
    // Expected: some confirmation step (declined here) — the tournament survives a single click.
    expect(latest === undefined || latest !== null).toBe(true);
    expect(screen.queryAllByText(/Quarterfinals/).length).toBeGreaterThan(0); // label appears in several places
    confirmSpy.mockRestore();
  });
});

describe('TournamentScreen — simulate buttons', () => {
  it('Quick Sim plays the user\'s next match and advances the Next Match strip', () => {
    let latest: TournamentState | null = null;
    const t0 = createTournament('arg', 16, 99);
    const first = getNextUserTournamentMatch(t0)!;
    render(<TournamentHarness initial={t0} onState={(t) => (latest = t)} />);
    expect(screen.getByText(/MD 1/)).toBeTruthy();
    fireEvent.click(document.getElementById('btn-sim-next-wc')!);
    const t1 = latest as unknown as TournamentState;
    expect(t1.matches.find((m) => m.id === first.id)!.played).toBe(true);
    expect(screen.getByText(/MD 2/)).toBeTruthy();
  });

  it('"Sim Other Fixtures" plays every group match except the user\'s', () => {
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={createTournament('arg', 16, 5)} onState={(t) => (latest = t)} />);
    fireEvent.click(SIM_OTHERS_BTN()!);
    const t = latest as unknown as TournamentState;
    for (const m of t.matches) {
      const userInvolved = m.homeTeamId === 'arg' || m.awayTeamId === 'arg';
      expect(m.played).toBe(!userInvolved);
    }
    expect(t.currentStage).toBe('group');
  });

  it('"Sim Whole Group Stage" moves to the knockouts and the bracket tab shows the QF fixtures', () => {
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={createTournament('arg', 16, 5)} onState={(t) => (latest = t)} />);
    fireEvent.click(STAGE_SIM_BTN()!);
    const t = latest as unknown as TournamentState;
    expect(t.currentStage).toBe('qf');
    expect(screen.getByText('Quarterfinals')).toBeTruthy();
    fireEvent.click(screen.getByText(/Knockout Bracket/));
    const qfHeader = screen.getByText('QF');
    const panel = qfHeader.parentElement!;
    expect(within(panel).getAllByText('Sim')).toHaveLength(4);
    // played group standings: every team has played 3
    fireEvent.click(screen.getByText('Group Standings'));
    const tables = document.querySelectorAll('table.data-table tbody tr');
    expect(tables.length).toBe(16);
  });

  it('the per-match "Sim" button in the bracket tab records that match', () => {
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={createTournament('arg', 16, 5)} onState={(t) => (latest = t)} />);
    fireEvent.click(screen.getByText(/Knockout Bracket/));
    const simButtons = screen.getAllByText('Sim');
    expect(simButtons.length).toBe(24);
    fireEvent.click(simButtons[0]);
    const t = latest as unknown as TournamentState;
    expect(t.matches.filter((m) => m.played)).toHaveLength(1);
    expect(screen.getAllByText('Sim')).toHaveLength(23);
  });

  it('Golden Boot tab populates after simulated matches', () => {
    render(<TournamentHarness initial={createTournament('arg', 16, 5)} />);
    fireEvent.click(screen.getByText(/Golden Boot & Glove/));
    expect(screen.getByText(/Play or simulate matches/)).toBeTruthy();
    fireEvent.click(STAGE_SIM_BTN()!);
    expect(screen.queryByText(/Play or simulate matches/)).toBeNull();
  });

  it('regression: repeatedly pressing "Sim Whole <stage>" finishes the World Cup (third-place match is never simulated)', () => {
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={createTournament('arg', 16, 5)} onState={(t) => (latest = t)} />);
    for (let i = 0; i < 8 && STAGE_SIM_BTN(); i++) fireEvent.click(STAGE_SIM_BTN()!);
    const t = latest as unknown as TournamentState;
    // Expected: champion crowned, stage 'complete', champion banner visible
    expect(t.matches.find((m) => m.stage === 'third')?.played).toBe(true);
    expect(t.currentStage).toBe('complete');
    expect(screen.getByText('WORLD CUP 2026 CHAMPIONS')).toBeTruthy();
  });

  it('regression: in a 32-team tournament "Sim Whole Finals" / "Sim Other Fixtures" leave the tournament stuck in "Finals"', () => {
    let latest: TournamentState | null = null;
    render(<TournamentHarness initial={createTournament('fra', 32, 11)} onState={(t) => (latest = t)} />);
    for (let i = 0; i < 10 && STAGE_SIM_BTN(); i++) fireEvent.click(STAGE_SIM_BTN()!);
    if (SIM_OTHERS_BTN()) fireEvent.click(SIM_OTHERS_BTN()!);
    const t = latest as unknown as TournamentState;
    expect(t.currentStage).toBe('complete');
    expect(t.championId).not.toBeNull();
  });
});

// =============================================================================================
// App ↔ Tournament
// =============================================================================================
describe('App — tournament match flow', () => {
  function seedTournament(userTeamId = 'arg', format: 16 | 32 = 16, seed = 21): TournamentState {
    const t = createTournament(userTeamId, format, seed);
    preloadSave({ tournament: t });
    return t;
  }

  it('creating a tournament in App persists it to storage and the home tile shows "Resume"', async () => {
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.change(screen.getByRole('combobox'), { target: { value: 'esp' } });
    fireEvent.click(document.getElementById('btn-create-tournament')!);
    expect(storedSave()?.tournament?.userTeamId).toBe('esp');
    fireEvent.click(document.getElementById('nav-home')!);
    expect(screen.getByText(/Resume · GROUP/)).toBeTruthy();
  });

  it('Play Match starts MatchView with the right teams, control side and group-stage rules', async () => {
    const t = seedTournament('arg');
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.click(document.getElementById('btn-play-next-wc')!);
    expect(screen.getByTestId('mock-match')).toBeTruthy();
    const next = getNextUserTournamentMatch(t)!;
    const p = lastMatchProps();
    expect(p.homeTeam.id).toBe(next.homeTeamId);
    expect(p.awayTeam.id).toBe(next.awayTeamId);
    expect(p.matchSettings.controlSide).toBe(next.homeTeamId === 'arg' ? 'home' : 'away');
    expect(p.matchSettings.extraTime).toBe(false);
    expect(p.matchSettings.penalties).toBe(false);
  });

  it('user plays as the AWAY side when the fixture lists them away', async () => {
    // A lower-pot nation is not first in its group, so it has away fixtures
    const weakest = [...NATIONAL_TEAMS].sort((a, b) => a.ovr - b.ovr)[0].id;
    const t = createTournament(weakest, 16, 21);
    const userMatches = t.matches.filter((m) => m.homeTeamId === weakest || m.awayTeamId === weakest);
    const awayMatch = userMatches.find((m) => m.awayTeamId === weakest)!;
    expect(awayMatch).toBeTruthy();
    for (const m of userMatches) {
      if (m === awayMatch) break;
      m.played = true; m.homeScore = 1; m.awayScore = 1;
    }
    preloadSave({ tournament: t });
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.click(document.getElementById('btn-play-next-wc')!);
    const p = lastMatchProps();
    expect(p.awayTeam.id).toBe(weakest);
    expect(p.matchSettings.controlSide).toBe('away');
    finishMockMatchUserWins(weakest, 1, 0);
    const m = storedSave()!.tournament!.matches.find((x) => x.id === awayMatch.id)!;
    expect([m.homeScore, m.awayScore]).toEqual([0, 1]);
  });

  it('finishing the match records the result, returns to the tournament screen, logs recent match and persists', async () => {
    const t = seedTournament('arg');
    const next = getNextUserTournamentMatch(t)!;
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.click(document.getElementById('btn-play-next-wc')!);
    finishMockMatchUserWins('arg', 3, 1);
    expect(screen.queryByTestId('mock-match')).toBeNull();
    expect(document.getElementById('btn-sim-stage-wc')).toBeTruthy();
    const saved = storedSave()!;
    const m = saved.tournament!.matches.find((x) => x.id === next.id)!;
    expect(m.played).toBe(true);
    const userScore = next.homeTeamId === 'arg' ? m.homeScore : m.awayScore;
    const oppScore = next.homeTeamId === 'arg' ? m.awayScore : m.homeScore;
    expect([userScore, oppScore]).toEqual([3, 1]);
    expect(saved.recentMatches[0]).toMatchObject({ mode: 'tournament', homeTeamId: next.homeTeamId, awayTeamId: next.awayTeamId });
    // Golden Boot shows the scorer from the played match
    fireEvent.click(screen.getByText(/Golden Boot & Glove/));
    expect(screen.getAllByText(/Striker/).length).toBeGreaterThan(0);
    // Group table row for arg shows 1 played & 3 pts
    fireEvent.click(screen.getByText('Group Standings'));
    const row = document.querySelector('tr.user-row')!;
    expect(row.textContent).toContain('Argentina');
    const cells = Array.from(row.querySelectorAll('td')).map((td) => td.textContent);
    expect(cells[1]).toBe('1');
    expect(cells[6]).toBe('3');
  });

  it('quitting the match (onExit) returns to the tournament and leaves the fixture unplayed', async () => {
    const t = seedTournament('arg');
    const next = getNextUserTournamentMatch(t)!;
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.click(document.getElementById('btn-play-next-wc')!);
    act(() => lastMatchProps().onExit());
    expect(document.getElementById('btn-play-next-wc')).toBeTruthy();
    expect(screen.getByText(new RegExp(`${getTeamById(next.homeTeamId).name} vs ${getTeamById(next.awayTeamId).name}`))).toBeTruthy();
    const saved = storedSave();
    expect(saved === null || !saved.tournament!.matches.find((x) => x.id === next.id)!.played).toBe(true);
  });

  it('knockout matches are started with extra time and penalties enabled; a shootout winner advances', async () => {
    // Sim group stage, then make sure arg is in the QF by retrying seeds
    let t: TournamentState | null = null;
    for (let seed = 1; seed < 200; seed++) {
      const cand = simulateAllPendingInStage(createTournament('arg', 16, seed));
      if (getNextUserTournamentMatch(cand)?.stage === 'qf') { t = cand; break; }
    }
    expect(t).not.toBeNull();
    preloadSave({ tournament: t! });
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.click(document.getElementById('btn-play-next-wc')!);
    const p = lastMatchProps();
    expect(p.matchSettings.extraTime).toBe(true);
    expect(p.matchSettings.penalties).toBe(true);
    // 1-1, user loses on penalties
    const userHome = p.homeTeam.id === 'arg';
    const summary = makeSummary(p.homeTeam.id, p.awayTeam.id, 1, 1, {
      homePenScore: userHome ? 3 : 5,
      awayPenScore: userHome ? 5 : 3,
      winner: userHome ? 'away' : 'home',
    });
    act(() => p.onFinishMatch(summary));
    const saved = storedSave()!;
    const qf = saved.tournament!.matches.find((m) => m.stage === 'qf' && (m.homeTeamId === 'arg' || m.awayTeamId === 'arg'))!;
    expect(qf.winnerId).not.toBe('arg');
    fireEvent.click(screen.getByText(/Knockout Bracket/));
    expect(screen.getByText(/\(3-5p\)|\(5-3p\)/)).toBeTruthy();
    // user eliminated → no Next Match strip
    expect(document.getElementById('btn-play-next-wc')).toBeNull();
  });

  it('regression: after the user plays and wins the Final the tournament can be completed from the header buttons (champion banner)', async () => {
    seedTournament('arg', 16, 3);
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    // Play every user match (winning), sim everything else with the header buttons
    for (let guard = 0; guard < 30; guard++) {
      const playBtn = document.getElementById('btn-play-next-wc');
      if (playBtn) {
        fireEvent.click(playBtn);
        finishMockMatchUserWins('arg', 2, 0);
        continue;
      }
      const sim = SIM_OTHERS_BTN();
      if (!sim) break;
      const before = storedSave()?.updatedAt;
      fireEvent.click(sim);
      if (document.getElementById('btn-play-next-wc')) continue;
      const stageBtn = STAGE_SIM_BTN();
      if (stageBtn) fireEvent.click(stageBtn);
      if (storedSave()?.updatedAt === before && guard > 20) break;
    }
    const t = storedSave()!.tournament!;
    const final = t.matches.find((m) => m.stage === 'final');
    expect(final?.played).toBe(true);
    expect(final?.winnerId).toBe('arg');
    // Expected: tournament complete, user crowned
    expect(t.currentStage).toBe('complete');
    expect(t.championId).toBe('arg');
    expect(screen.getByText('WORLD CUP 2026 CHAMPIONS')).toBeTruthy();
  });

  it('BUG: clicking "Main Menu" on the full-time result screen silently discards a finished tournament result', async () => {
    const t = seedTournament('arg');
    const next = getNextUserTournamentMatch(t)!;
    await renderApp();
    fireEvent.click(document.getElementById('nav-tournament')!);
    (globalThis as Record<string, unknown>).__REAL_MATCHVIEW__ = true;
    (globalThis as Record<string, unknown>).__FORCE_FULLTIME__ = { home: 2, away: 1 };
    fireEvent.click(document.getElementById('btn-play-next-wc')!);
    // wait for rAF loop to render the post-match modal
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    const modal = await screen.findByTestId('post-match-modal');
    expect(within(modal).getByText('Continue')).toBeTruthy();
    fireEvent.click(within(modal).getByText('Main Menu'));
    // Expected: the 90 minutes that were played count (result recorded), or the button is absent.
    const saved = storedSave();
    const m = saved?.tournament?.matches.find((x) => x.id === next.id);
    expect(m?.played).toBe(true);
  });
});

// =============================================================================================
// Career screen
// =============================================================================================
describe('CareerScreen — setup, management tabs, reset', () => {
  it('setup offers only clubs; blank manager name falls back to "Manager"; contract starts season 1', () => {
    let latest: CareerState | null = null;
    render(<CareerHarness initial={null} onState={(c) => (latest = c)} />);
    const select = screen.getByRole('combobox') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value).sort()).toEqual(CLUB_TEAMS.map((c) => c.id).sort());
    fireEvent.change(screen.getByRole('textbox'), { target: { value: '   ' } });
    fireEvent.change(select, { target: { value: CLUB_TEAMS[CLUB_TEAMS.length - 1].id } });
    fireEvent.click(document.getElementById('btn-create-career')!);
    const c = latest as unknown as CareerState;
    expect(c.managerName).toBe('Manager');
    expect(c.teamId).toBe(CLUB_TEAMS[CLUB_TEAMS.length - 1].id);
    expect(c.leagueTeamIds).toContain(c.teamId);
    expect(screen.getByText(/Season 1/)).toBeTruthy();
    expect(screen.getAllByText(/Matchday 1 ·/).length).toBeGreaterThan(0);
    expect(document.getElementById('btn-play-career-fixture')).toBeTruthy();
  });

  it('"Sim Others" plays every other fixture of the matchday but keeps the user\'s fixture', () => {
    let latest: CareerState | null = null;
    render(<CareerHarness initial={createCareer('mad', 'T')} onState={(c) => (latest = c)} />);
    fireEvent.click(screen.getByText('Sim Others'));
    const c = latest as unknown as CareerState;
    const md1 = c.fixtures.filter((f) => f.matchday === 1);
    for (const f of md1) expect(f.played).toBe(!(f.homeTeamId === 'mad' || f.awayTeamId === 'mad'));
    expect(c.currentMatchday).toBe(1);
    expect(document.getElementById('btn-play-career-fixture')).toBeTruthy();
  });

  it('simulating the whole season (18 matchdays) completes it, and "Start Season 2" resets the campaign', () => {
    let latest: CareerState | null = null;
    render(<CareerHarness initial={createCareer('mad', 'T')} onState={(c) => (latest = c)} />);
    for (let i = 0; i < 18; i++) fireEvent.click(document.getElementById('btn-sim-matchday')!);
    let c = latest as unknown as CareerState;
    expect(c.seasonComplete).toBe(true);
    expect(c.fixtures.every((f) => f.played)).toBe(true);
    expect(document.getElementById('btn-sim-matchday')).toBeNull();
    expect(screen.getByText(/Season finished!/)).toBeTruthy();
    fireEvent.click(screen.getByText('League Table'));
    const rows = document.querySelectorAll('table.data-table tbody tr');
    expect(rows).toHaveLength(10);
    for (const r of Array.from(rows)) expect(r.querySelectorAll('td')[2].textContent).toBe('18');
    fireEvent.click(document.getElementById('btn-next-season')!);
    c = latest as unknown as CareerState;
    expect(c.season).toBe(2);
    expect(c.currentMatchday).toBe(1);
    expect(c.fixtures.every((f) => !f.played)).toBe(true);
    expect(screen.getByText(/Season 2/)).toBeTruthy();
  });

  it('training: three drills use up the energy and disable the Train buttons; a new matchday recharges it', () => {
    const notes: string[] = [];
    let latest: CareerState | null = null;
    render(<CareerHarness initial={createCareer('mad', 'T')} onState={(c) => (latest = c)} onNotify={(m) => notes.push(m)} />);
    fireEvent.click(screen.getByText('Training'));
    for (let i = 0; i < 3; i++) fireEvent.click(screen.getAllByText('Train')[0]);
    expect((latest as unknown as CareerState).trainingEnergy).toBe(0);
    expect(notes.filter((n) => n.includes('trained'))).toHaveLength(3);
    for (const b of screen.getAllByText('Train')) expect((b as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(document.getElementById('btn-sim-matchday')!);
    expect((latest as unknown as CareerState).trainingEnergy).toBe(3);
    for (const b of screen.getAllByText('Train')) expect((b as HTMLButtonElement).disabled).toBe(false);
  });

  it('transfers: buy then sell updates squad, budget and notifies; searching filters the market', () => {
    const notes: string[] = [];
    let latest: CareerState | null = null;
    const c0 = createCareer('mad', 'T');
    render(<CareerHarness initial={c0} onState={(c) => (latest = c)} onNotify={(m) => notes.push(m)} />);
    fireEvent.click(screen.getByText(/Transfers/));
    const squad0 = c0.customTeams.mad.players.length;
    fireEvent.click(screen.getAllByText('Buy')[0]);
    let c = latest as unknown as CareerState;
    expect(notes[notes.length - 1]).toMatch(/^Signed |Insufficient/);
    if (notes[notes.length - 1].startsWith('Signed')) {
      expect(c.customTeams.mad.players.length).toBe(squad0 + 1);
      expect(c.budget).toBeLessThan(c0.budget);
    }
    const budgetBeforeSell = (latest ?? c0).budget;
    fireEvent.click(screen.getAllByText('Sell')[0]);
    c = latest as unknown as CareerState;
    expect(notes[notes.length - 1]).toMatch(/^Sold /);
    expect(c.budget).toBeGreaterThan(budgetBeforeSell);
    fireEvent.change(screen.getByPlaceholderText('Search player...'), { target: { value: 'zzzz-nobody' } });
    expect(screen.queryAllByText('Buy')).toHaveLength(0);
  });

  it('youth academy: promoting a prospect moves them into the squad and empties the list after all four', () => {
    let latest: CareerState | null = null;
    render(<CareerHarness initial={createCareer('mad', 'T')} onState={(c) => (latest = c)} />);
    fireEvent.click(screen.getByText(/Youth Academy/));
    for (let i = 0; i < 4; i++) fireEvent.click(screen.getAllByText('Promote')[0]);
    const c = latest as unknown as CareerState;
    expect(c.youthProspects).toHaveLength(0);
    expect(c.customTeams.mad.players.filter((p) => p.isYouth)).toHaveLength(4);
    expect(screen.getByText(/All prospects promoted/)).toBeTruthy();
  });

  it('inbox shows board welcome and later messages', () => {
    render(<CareerHarness initial={createCareer('mad', 'T')} />);
    fireEvent.click(screen.getByText(/Inbox \(1\)/));
    expect(screen.getByText(/Welcome to Real Madrid CF/)).toBeTruthy();
  });

  it('"Reset" returns to the setup screen', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(true); // 17-3: reset now asks for confirmation
    render(<CareerHarness initial={createCareer('mad', 'T')} />);
    fireEvent.click(screen.getByText('Reset'));
    expect(confirmSpy).toHaveBeenCalledTimes(1);
    expect(document.getElementById('btn-create-career')).toBeTruthy();
    confirmSpy.mockRestore();
  });

  it('regression: a single click on "Reset" must not instantly wipe a career in progress (no confirmation)', () => {
    const confirmSpy = vi.spyOn(window, 'confirm').mockReturnValue(false);
    let latest: CareerState | null | undefined;
    render(<CareerHarness initial={createCareer('mad', 'T')} onState={(c) => (latest = c)} />);
    for (let i = 0; i < 5; i++) fireEvent.click(document.getElementById('btn-sim-matchday')!);
    fireEvent.click(screen.getByText('Reset'));
    expect(latest).not.toBeNull();
    expect(document.getElementById('btn-create-career')).toBeNull();
    confirmSpy.mockRestore();
  });
});

// =============================================================================================
// App ↔ Career
// =============================================================================================
describe('App — career fixture flow', () => {
  function seedCareer(teamId = 'mad'): CareerState {
    const c = createCareer(teamId, 'Tester');
    preloadSave({ career: c });
    return c;
  }

  it('Play Fixture starts MatchView with the career squads, correct control side and league rules', async () => {
    const c = seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    fireEvent.click(document.getElementById('btn-play-career-fixture')!);
    const fix = c.fixtures.find((f) => f.matchday === 1 && (f.homeTeamId === 'mad' || f.awayTeamId === 'mad'))!;
    const p = lastMatchProps();
    expect(p.homeTeam.id).toBe(fix.homeTeamId);
    expect(p.awayTeam.id).toBe(fix.awayTeamId);
    expect(p.matchSettings.controlSide).toBe(fix.homeTeamId === 'mad' ? 'home' : 'away');
    expect(p.matchSettings.extraTime).toBe(false);
    expect(p.matchSettings.penalties).toBe(false);
  });

  it('a signed player is part of the squad App hands to MatchView', async () => {
    seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    fireEvent.click(screen.getByText(/Transfers/));
    // Find an affordable player: search the cheapest by clicking Buy until one succeeds
    const buys = screen.getAllByText('Buy');
    for (const b of buys) {
      fireEvent.click(b);
      if (storedSave()?.career?.transferHistory.length) break;
    }
    const signed = storedSave()!.career!.transferHistory[0];
    expect(signed).toBeTruthy();
    fireEvent.click(screen.getByText('Hub'));
    fireEvent.click(document.getElementById('btn-play-career-fixture')!);
    const p = lastMatchProps();
    const userTeam = p.homeTeam.id === 'mad' ? p.homeTeam : p.awayTeam;
    expect(userTeam.players.map((pl) => pl.name)).toContain(signed.playerName);
  });

  it('finishing a fixture records it, returns to Career hub, updates board rating, then Sim Matchday advances', async () => {
    const c = seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    fireEvent.click(document.getElementById('btn-play-career-fixture')!);
    finishMockMatchUserWins('mad', 2, 1);
    expect(screen.queryByTestId('mock-match')).toBeNull();
    expect(screen.getByText(/Fixture completed/)).toBeTruthy();
    let saved = storedSave()!;
    const fix = saved.career!.fixtures.find((f) => f.matchday === 1 && (f.homeTeamId === 'mad' || f.awayTeamId === 'mad'))!;
    expect(fix.played).toBe(true);
    expect(saved.career!.managerRating).toBe(c.managerRating + 3);
    expect(saved.recentMatches[0].mode).toBe('career');
    fireEvent.click(document.getElementById('btn-sim-matchday')!);
    saved = storedSave()!;
    expect(saved.career!.currentMatchday).toBe(2);
    expect(screen.getAllByText(/Matchday 2 ·/).length).toBeGreaterThan(0);
    expect(document.getElementById('btn-play-career-fixture')).toBeTruthy();
  });

  it('quitting a career match leaves the fixture unplayed and returns to the career hub', async () => {
    seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    fireEvent.click(document.getElementById('btn-play-career-fixture')!);
    act(() => lastMatchProps().onExit());
    expect(document.getElementById('btn-play-career-fixture')).toBeTruthy();
    const saved = storedSave();
    expect(saved === null || saved.career!.fixtures.every((f) => !f.played)).toBe(true);
  });

  it('playing every user fixture through App for a full season ends the season and allows Season 2', async () => {
    seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    for (let md = 1; md <= 18; md++) {
      fireEvent.click(document.getElementById('btn-play-career-fixture')!);
      finishMockMatchUserWins('mad', 3, 0);
      if (document.getElementById('btn-sim-matchday')) fireEvent.click(screen.getByText('Sim Others'));
    }
    const saved = storedSave()!;
    expect(saved.career!.seasonComplete).toBe(true);
    expect(saved.career!.trophies).toContain('Season 1 Super League Champions');
    expect(screen.getByText(/Season finished!/)).toBeTruthy();
    expect(screen.getByText(/Season 1 Super League Champions/)).toBeTruthy();
    fireEvent.click(document.getElementById('btn-next-season')!);
    expect(storedSave()!.career!.season).toBe(2);
    expect(storedSave()!.career!.trophies).toHaveLength(1);
  });

  it('switching to the World Cup mid-career and back keeps career progress (independent saves)', async () => {
    seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    fireEvent.click(document.getElementById('btn-sim-matchday')!);
    fireEvent.click(document.getElementById('nav-tournament')!);
    fireEvent.click(document.getElementById('btn-create-tournament')!);
    fireEvent.click(document.getElementById('nav-career')!);
    expect(screen.getAllByText(/Matchday 2 ·/).length).toBeGreaterThan(0);
    const s = storedSave()!;
    expect(s.career!.currentMatchday).toBe(2);
    expect(s.tournament).not.toBeNull();
  });

  it('BUG: clicking "Main Menu" on the full-time result screen silently discards a finished career result', async () => {
    seedCareer('mad');
    await renderApp();
    fireEvent.click(document.getElementById('nav-career')!);
    (globalThis as Record<string, unknown>).__REAL_MATCHVIEW__ = true;
    (globalThis as Record<string, unknown>).__FORCE_FULLTIME__ = { home: 1, away: 0 };
    fireEvent.click(document.getElementById('btn-play-career-fixture')!);
    await act(async () => {
      await new Promise((r) => setTimeout(r, 150));
    });
    const modal = await screen.findByTestId('post-match-modal');
    fireEvent.click(within(modal).getByText('Main Menu'));
    const fixes = storedSave()?.career?.fixtures ?? [];
    expect(fixes.some((f) => f.played)).toBe(true);
  });
});
