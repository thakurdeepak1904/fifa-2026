import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Home, Play, Trophy, Briefcase, Users, Target, Settings, Volume2, VolumeX, Maximize2 } from 'lucide-react';
import {
  CareerFixture,
  CareerState,
  GameSettings,
  MatchResultSummary,
  MatchSettings,
  SaveData,
  SkillGameType,
  TeamData,
  TeamTactics,
  TournamentMatch,
} from './game/types';
import { getTeamById } from './data/teams';
import { clearSaveData, createDefaultSave, loadSaveData, persistSaveData } from './modes/storage';
import { applyTournamentResult } from './modes/tournament';
import { applyCareerMatchResult, getCareerTeam } from './modes/career';
import { soundEngine } from './audio/soundEngine';
import { KickOffScreen } from './ui/KickOffScreen';
import { TournamentScreen } from './ui/TournamentScreen';
import { CareerScreen } from './ui/CareerScreen';
import { SquadBuilderScreen } from './ui/SquadBuilderScreen';
import { SkillGamesScreen } from './ui/SkillGamesScreen';
import { SettingsScreen } from './ui/SettingsScreen';
import { MatchView } from './ui/MatchView';

type ScreenId = 'home' | 'kickoff' | 'tournament' | 'career' | 'squads' | 'skills' | 'settings' | 'match';

interface ActiveMatch {
  /** Unique per match: used as MatchView's key so every new match gets a fresh MatchView. */
  id: number;
  homeTeam: TeamData;
  awayTeam: TeamData;
  settings: MatchSettings;
  startInPenalties?: boolean;
  context:
    | { kind: 'kickoff' }
    | { kind: 'tournament'; matchId: string }
    | { kind: 'career'; fixtureId: string };
}

type MatchCommand = { type: 'pause' | 'camera'; seq: number };
type SaveUpdater = (prev: SaveData) => SaveData;

/** Applies Squad Builder edits (lineup, takers, tactics) to a team. */
function applyCustomizations(save: SaveData, team: TeamData): TeamData {
  const sq = save.customSquads[team.id];
  const tac = save.customTactics[team.id];
  return {
    ...team,
    startingIds: sq?.startingIds || team.startingIds,
    benchIds: sq?.benchIds || team.benchIds,
    captainId: sq?.captainId || team.captainId,
    penaltyTakerId: sq?.penaltyTakerId || team.penaltyTakerId,
    freeKickTakerId: sq?.freeKickTakerId || team.freeKickTakerId,
    cornerTakerId: sq?.cornerTakerId || team.cornerTakerId,
    defaultTactics: tac ? { ...tac } : team.defaultTactics,
  };
}

/**
 * Career rosters change (sales, signings, youth), so a Squad Builder lineup saved for the club is
 * applied only where it still fits the current career roster: 11 unique starters who are all at
 * the club. Players at the club who aren't in the saved XI/bench (e.g. new signings) stay on the
 * bench, and takers who left fall back to the career team's own choice.
 */
function applyCareerCustomizations(save: SaveData, team: TeamData): TeamData {
  const sq = save.customSquads[team.id];
  const tac = save.customTactics[team.id];
  const out: TeamData = { ...team, defaultTactics: tac ? { ...tac } : team.defaultTactics };
  if (!sq || !Array.isArray(sq.startingIds)) return out;
  const roster = new Set(team.players.map((p) => p.id));
  const starters = sq.startingIds;
  if (starters.length !== 11 || new Set(starters).size !== 11 || !starters.every((id) => roster.has(id))) return out;
  const taken = new Set(starters);
  const bench: string[] = [];
  for (const id of [...(sq.benchIds || []), ...team.benchIds, ...team.players.map((p) => p.id)]) {
    if (roster.has(id) && !taken.has(id)) { taken.add(id); bench.push(id); }
  }
  const pick = (id: string | undefined, fallback: string) => (id && roster.has(id) ? id : fallback);
  return {
    ...out,
    startingIds: [...starters],
    benchIds: bench,
    captainId: pick(sq.captainId, team.captainId),
    penaltyTakerId: pick(sq.penaltyTakerId, team.penaltyTakerId),
    freeKickTakerId: pick(sq.freeKickTakerId, team.freeKickTakerId),
    cornerTakerId: pick(sq.cornerTakerId, team.cornerTakerId),
  };
}

function careerTeamFor(save: SaveData, career: CareerState, teamId: string): TeamData {
  const team = getCareerTeam(career, teamId);
  // Once the XI was picked in the career Lineup tab (which can include signings), that lineup is used as is;
  // only the Squad Builder tactics still apply.
  if (teamId === career.teamId && career.customLineup) {
    const tac = save.customTactics[team.id];
    return { ...team, defaultTactics: tac ? { ...tac } : team.defaultTactics };
  }
  return applyCareerCustomizations(save, team);
}

interface ErrorBoundaryProps {
  children: React.ReactNode;
  onRecover: () => void;
  recoverLabel: string;
  onResetSave?: () => void;
}

/** Keeps one broken screen (e.g. from a bad save) from white-screening the whole app. */
class ScreenErrorBoundary extends React.Component<ErrorBoundaryProps, { error: unknown }> {
  state = { error: null as unknown };

  static getDerivedStateFromError(error: unknown) {
    return { error };
  }

  componentDidCatch(error: unknown) {
    console.error('[FIFA 2026] Screen crashed:', error);
  }

  render() {
    if (this.state.error === null) return this.props.children;
    return (
      <div className="panel" role="alert" style={{ maxWidth: 560, margin: '64px auto', padding: 24, textAlign: 'center' }}>
        <h2>Something went wrong</h2>
        <p>This screen hit an unexpected error. Your other progress is still saved.</p>
        <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginTop: 16 }}>
          <button className="btn btn-primary" onClick={() => { this.setState({ error: null }); this.props.onRecover(); }}>
            {this.props.recoverLabel}
          </button>
          {this.props.onResetSave && (
            <button
              className="btn btn-danger"
              onClick={() => {
                if (window.confirm('Reset all save data? Tournament, career, squads and scores will be lost.')) {
                  this.setState({ error: null });
                  this.props.onResetSave?.();
                }
              }}
            >
              Reset Save Data
            </button>
          )}
        </div>
      </div>
    );
  }
}

export const App: React.FC = () => {
  const [screen, setScreen] = useState<ScreenId>('home');
  const [save, setSave] = useState<SaveData>(() => createDefaultSave());
  const [activeMatch, setActiveMatch] = useState<ActiveMatch | null>(null);
  const [matchCommand, setMatchCommand] = useState<MatchCommand | undefined>(undefined);
  const [toast, setToast] = useState<string | null>(null);
  const [isDesktopApp, setIsDesktopApp] = useState(false);

  // Latest save, readable from long-lived callbacks (menu listener) without stale closures.
  const saveRef = useRef(save);
  // Until the stored save has loaded, changes are applied on screen and queued, never written:
  // writing then would replace the player's progress on disk with a default save.
  const loadedRef = useRef(false);
  const pendingRef = useRef<SaveUpdater[]>([]);
  const toastTimerRef = useRef<number | undefined>(undefined);
  const matchIdRef = useRef(0);
  const commandSeqRef = useRef(0);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3200);
  }, []);

  useEffect(() => () => window.clearTimeout(toastTimerRef.current), []);

  const writeSave = useCallback((data: SaveData) => {
    void persistSaveData(data).then((r) => {
      if (!r.ok) notify(`Save failed: ${r.error ?? 'unknown error'}`);
    });
  }, [notify]);

  const replaceSave = useCallback((next: SaveData) => {
    saveRef.current = next;
    setSave(next);
  }, []);

  const commitSave = useCallback((updater: SaveUpdater) => {
    const next = updater(saveRef.current);
    replaceSave(next);
    if (loadedRef.current) writeSave(next);
    else pendingRef.current.push(updater);
  }, [replaceSave, writeSave]);

  const startMatch = useCallback((match: Omit<ActiveMatch, 'id'>) => {
    matchIdRef.current += 1;
    setMatchCommand(undefined);
    setActiveMatch({ ...match, id: matchIdRef.current });
    setScreen('match');
  }, []);

  useEffect(() => {
    let cancelled = false;
    void loadSaveData().then((loaded) => {
      if (cancelled) return;
      // Re-apply anything the player changed while the save was loading, so it isn't lost.
      const pending = pendingRef.current;
      pendingRef.current = [];
      const merged = pending.reduce((acc, fn) => fn(acc), loaded);
      loadedRef.current = true;
      replaceSave(merged);
      if (pending.length > 0) writeSave(merged);
      soundEngine.applySettings(merged.settings);
    });
    let unsubscribe: (() => void) | undefined;
    if (window.fifaDesktop?.isDesktop) {
      setIsDesktopApp(true);
      unsubscribe = window.fifaDesktop.onMenuAction((action) => {
        if (action === 'home') { setActiveMatch(null); setScreen('home'); }
        else if (action === 'kickoff') { setActiveMatch(null); setScreen('kickoff'); }
        else if (action === 'tournament') { setActiveMatch(null); setScreen('tournament'); }
        else if (action === 'career') { setActiveMatch(null); setScreen('career'); }
        else if (action === 'skills') { setActiveMatch(null); setScreen('skills'); }
        else if (action === 'settings' || action === 'controls') { setActiveMatch(null); setScreen('settings'); }
        else if (action === 'pause' || action === 'camera') {
          commandSeqRef.current += 1;
          setMatchCommand({ type: action, seq: commandSeqRef.current });
        } else if (action === 'penalties') {
          const cur = saveRef.current;
          const ms: MatchSettings = {
            difficulty: cur.settings.defaultDifficulty,
            halfLengthMinutes: 2,
            timeOfDay: 'night',
            weather: 'clear',
            stadiumId: 'metlife',
            camera: 'tele',
            extraTime: false,
            penalties: true,
            controlSide: 'home',
          };
          startMatch({
            homeTeam: applyCustomizations(cur, getTeamById('arg')),
            awayTeam: applyCustomizations(cur, getTeamById('fra')),
            settings: ms,
            startInPenalties: true,
            context: { kind: 'kickoff' },
          });
        } else if (action === 'mute') {
          commitSave((p) => {
            const nextSettings = { ...p.settings, muted: !p.settings.muted };
            soundEngine.applySettings(nextSettings);
            return { ...p, settings: nextSettings };
          });
        }
      });
    }
    return () => {
      cancelled = true;
      unsubscribe?.();
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const defaultMatchSettings: MatchSettings = {
    difficulty: save.settings.defaultDifficulty,
    halfLengthMinutes: save.settings.defaultHalfLength,
    timeOfDay: 'night',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: save.settings.defaultCamera,
    extraTime: true,
    penalties: true,
    controlSide: 'home',
  };

  const handleStartKickOff = (home: TeamData, away: TeamData, settings: MatchSettings, startInPenalties = false) => {
    soundEngine.playUiClick();
    startMatch({
      homeTeam: applyCustomizations(save, home),
      awayTeam: applyCustomizations(save, away),
      settings,
      startInPenalties,
      context: { kind: 'kickoff' },
    });
  };

  const handlePlayTournamentMatch = (tm: TournamentMatch) => {
    if (!save.tournament) return;
    const isHome = tm.homeTeamId === save.tournament.userTeamId;
    const ms: MatchSettings = {
      ...defaultMatchSettings,
      extraTime: tm.stage !== 'group',
      penalties: tm.stage !== 'group',
      controlSide: isHome ? 'home' : 'away',
    };
    startMatch({
      homeTeam: applyCustomizations(save, getTeamById(tm.homeTeamId)),
      awayTeam: applyCustomizations(save, getTeamById(tm.awayTeamId)),
      settings: ms,
      context: { kind: 'tournament', matchId: tm.id },
    });
  };

  const handlePlayCareerFixture = (fix: CareerFixture) => {
    if (!save.career) return;
    const isHome = fix.homeTeamId === save.career.teamId;
    const ms: MatchSettings = {
      ...defaultMatchSettings,
      extraTime: false,
      penalties: false,
      controlSide: isHome ? 'home' : 'away',
    };
    startMatch({
      homeTeam: careerTeamFor(save, save.career, fix.homeTeamId),
      awayTeam: careerTeamFor(save, save.career, fix.awayTeamId),
      settings: ms,
      context: { kind: 'career', fixtureId: fix.id },
    });
  };

  const handleFinishMatch = (summary: MatchResultSummary) => {
    const ctx = activeMatch?.context;
    commitSave((prev) => {
      const recent = [
        {
          date: new Date().toISOString(),
          homeTeamId: summary.homeTeamId,
          awayTeamId: summary.awayTeamId,
          homeScore: summary.homeScore,
          awayScore: summary.awayScore,
          mode: ctx?.kind || 'kickoff',
        },
        ...prev.recentMatches,
      ].slice(0, 25);

      if (ctx?.kind === 'tournament' && prev.tournament) {
        return {
          ...prev,
          tournament: applyTournamentResult(prev.tournament, ctx.matchId, summary),
          recentMatches: recent,
        };
      }
      if (ctx?.kind === 'career' && prev.career) {
        return {
          ...prev,
          career: applyCareerMatchResult(prev.career, ctx.fixtureId, summary),
          recentMatches: recent,
        };
      }
      return { ...prev, recentMatches: recent };
    });

    setActiveMatch(null);
    setMatchCommand(undefined);
    if (ctx?.kind === 'tournament') setScreen('tournament');
    else if (ctx?.kind === 'career') setScreen('career');
    else setScreen('home');
  };

  const handleToggleMute = () => {
    commitSave((prev) => {
      const nextSettings: GameSettings = { ...prev.settings, muted: !prev.settings.muted };
      soundEngine.applySettings(nextSettings);
      return { ...prev, settings: nextSettings };
    });
  };

  const go = (target: ScreenId) => {
    soundEngine.playUiClick();
    setActiveMatch(null);
    setScreen(target);
  };

  const handleResetAll = () => {
    void clearSaveData();
    const fresh = createDefaultSave();
    soundEngine.applySettings(fresh.settings);
    pendingRef.current = [];
    replaceSave(fresh);
  };

  if (screen === 'match' && activeMatch) {
    const exitMatch = () => {
      setActiveMatch(null);
      setMatchCommand(undefined);
      setScreen(activeMatch.context.kind === 'tournament' ? 'tournament' : activeMatch.context.kind === 'career' ? 'career' : 'home');
    };
    return (
      <ScreenErrorBoundary key={activeMatch.id} onRecover={exitMatch} recoverLabel="Leave Match">
        <MatchView
          key={activeMatch.id}
          homeTeam={activeMatch.homeTeam}
          awayTeam={activeMatch.awayTeam}
          matchSettings={activeMatch.settings}
          appSettings={save.settings}
          startInPenalties={activeMatch.startInPenalties}
          command={matchCommand}
          onExit={exitMatch}
          onFinishMatch={handleFinishMatch}
          onToggleMute={handleToggleMute}
        />
      </ScreenErrorBoundary>
    );
  }

  return (
    <div className="app-shell">
      <img src="./assets/hero_stadium.jpg" alt="" className="backdrop-image" aria-hidden="true" />
      <div className="backdrop-scrim" aria-hidden="true" />

      <div className="screen-layer">
        <header className="top-bar">
          <div
            className="brand-lockup"
            role="button"
            tabIndex={0}
            onClick={() => go('home')}
            onKeyDown={(e) => {
              if (e.key === 'Enter' || e.key === ' ') {
                e.preventDefault();
                go('home');
              }
            }}
            style={{ cursor: 'pointer' }}
          >
            <span className="brand-mark">FIFA</span>
            <span className="brand-year">2026</span>
            <span className="brand-sub">{isDesktopApp ? 'Desktop App' : 'Desktop Edition'}</span>
          </div>

          <nav className="top-nav" aria-label="Main navigation">
            <button id="nav-home" className={`nav-btn ${screen === 'home' ? 'active' : ''}`} onClick={() => go('home')}><Home size={14} /> Home</button>
            <button id="nav-kickoff" className={`nav-btn ${screen === 'kickoff' ? 'active' : ''}`} onClick={() => go('kickoff')}><Play size={14} /> Kick Off</button>
            <button id="nav-tournament" className={`nav-btn ${screen === 'tournament' ? 'active' : ''}`} onClick={() => go('tournament')}><Trophy size={14} /> World Cup</button>
            <button id="nav-career" className={`nav-btn ${screen === 'career' ? 'active' : ''}`} onClick={() => go('career')}><Briefcase size={14} /> Career</button>
            <button id="nav-squads" className={`nav-btn ${screen === 'squads' ? 'active' : ''}`} onClick={() => go('squads')}><Users size={14} /> Squads</button>
            <button id="nav-skills" className={`nav-btn ${screen === 'skills' ? 'active' : ''}`} onClick={() => go('skills')}><Target size={14} /> Skill Games</button>
            <button id="nav-settings" className={`nav-btn ${screen === 'settings' ? 'active' : ''}`} onClick={() => go('settings')}><Settings size={14} /> Settings</button>
            <button className="nav-btn" onClick={handleToggleMute} aria-label="Toggle Mute">
              {save.settings.muted ? <VolumeX size={15} /> : <Volume2 size={15} />}
            </button>
            {window.fifaDesktop?.toggleFullscreen && (
              <button className="nav-btn" onClick={() => void window.fifaDesktop?.toggleFullscreen()} aria-label="Toggle Fullscreen">
                <Maximize2 size={14} />
              </button>
            )}
          </nav>
        </header>

        <main className="content-scroll">
          <ScreenErrorBoundary key={screen} onRecover={() => setScreen('home')} recoverLabel="Back to Home" onResetSave={handleResetAll}>
            {screen === 'home' && (
              <div className="home-layout">
                <div className="hero-block">
                  <div className="hero-kicker">North America 2026 Championship</div>
                  <h1 className="hero-title">Own Every Moment on the Pitch</h1>
                  <p className="hero-copy">
                    Full 3D desktop football simulation featuring 44 national and club teams, North America host stadiums, live dynamic weather, World Cup 2026 bracket, Career Mode transfers, and custom tactics.
                  </p>
                  <div className="hero-actions">
                    <button
                      id="cta-quick-match"
                      className="btn btn-primary btn-lg"
                      onClick={() => handleStartKickOff(getTeamById('arg'), getTeamById('fra'), defaultMatchSettings)}
                    >
                      <Play size={18} /> Quick Match
                    </button>
                    <button id="cta-kickoff-setup" className="btn btn-gold btn-lg" onClick={() => go('kickoff')}>
                      Kick Off Setup
                    </button>
                    <button
                      id="cta-penalties"
                      className="btn btn-lg"
                      onClick={() => handleStartKickOff(getTeamById('bra'), getTeamById('esp'), defaultMatchSettings, true)}
                    >
                      Penalty Shootout
                    </button>
                  </div>
                </div>

                <div className="mode-rail">
                  <button className="mode-tile" id="tile-tournament" onClick={() => go('tournament')}>
                    <div className="mode-tile-title">World Cup 2026</div>
                    <div className="mode-tile-desc">16 or 32 nation tournament with full group standings, knockouts, Golden Boot & trophy ceremony.</div>
                    <div className="mode-tile-meta">{save.tournament ? `Resume · ${save.tournament.currentStage.toUpperCase()}` : 'Start Tournament'}</div>
                  </button>
                  <button className="mode-tile" id="tile-career" onClick={() => go('career')}>
                    <div className="mode-tile-title">Career Mode</div>
                    <div className="mode-tile-desc">Manage club budgets, buy & sell stars, train weekly drills, and promote youth prospects.</div>
                    <div className="mode-tile-meta">{save.career ? `Resume · Season ${save.career.season}` : 'New Career'}</div>
                  </button>
                  <button className="mode-tile" id="tile-squads" onClick={() => go('squads')}>
                    <div className="mode-tile-title">Squad Builder</div>
                    <div className="mode-tile-desc">Customize starting XI, 6 formations, team chemistry, pressing sliders, and set-piece takers.</div>
                    <div className="mode-tile-meta">44 Teams Ready</div>
                  </button>
                  <button className="mode-tile" id="tile-skills" onClick={() => go('skills')}>
                    <div className="mode-tile-title">Skill Games</div>
                    <div className="mode-tile-desc">Practice arena, target shooting, curling free kicks over walls, and high-speed passing rondo.</div>
                    <div className="mode-tile-meta">Best: {Math.max(save.skillHighScores.shooting, save.skillHighScores.freekick, save.skillHighScores.rondo)} pts</div>
                  </button>
                </div>
              </div>
            )}

            {screen === 'kickoff' && (
              <KickOffScreen
                defaultSettings={defaultMatchSettings}
                colorblindSafe={save.settings.colorblindSafeKits}
                onStartMatch={(h, a, s) => handleStartKickOff(h, a, s, false)}
                onStartPenalties={(h, a, s) => handleStartKickOff(h, a, s, true)}
              />
            )}

            {screen === 'tournament' && (
              <TournamentScreen
                tournament={save.tournament}
                onUpdateTournament={(t) => commitSave((prev) => ({ ...prev, tournament: t }))}
                onPlayMatch={handlePlayTournamentMatch}
              />
            )}

            {screen === 'career' && (
              <CareerScreen
                career={save.career}
                onUpdateCareer={(c) => commitSave((prev) => ({ ...prev, career: c }))}
                onPlayFixture={handlePlayCareerFixture}
                onNotify={notify}
              />
            )}

            {screen === 'squads' && (
              <SquadBuilderScreen
                save={save}
                onSaveSquad={(teamId, tactics: TeamTactics, squad) => {
                  commitSave((prev) => ({
                    ...prev,
                    customTactics: { ...prev.customTactics, [teamId]: tactics },
                    customSquads: { ...prev.customSquads, [teamId]: squad },
                  }));
                }}
                onNotify={notify}
              />
            )}

            {screen === 'skills' && (
              <SkillGamesScreen
                highScores={save.skillHighScores}
                onUpdateHighScore={(m: Exclude<SkillGameType, 'practice'>, sc) => {
                  commitSave((prev) => ({
                    ...prev,
                    skillHighScores: {
                      ...prev.skillHighScores,
                      [m]: Math.max(prev.skillHighScores[m], sc),
                    },
                  }));
                }}
              />
            )}

            {screen === 'settings' && (
              <SettingsScreen
                save={save}
                onUpdateSettings={(s) => commitSave((prev) => ({ ...prev, settings: s }))}
                onImportSave={(data) => {
                  soundEngine.applySettings(data.settings);
                  commitSave(() => data);
                }}
                onResetAll={handleResetAll}
                onNotify={notify}
              />
            )}
          </ScreenErrorBoundary>
        </main>
      </div>

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
};
export default App;
