import React, { useCallback, useEffect, useState } from 'react';
import { Home, Play, Trophy, Briefcase, Users, Target, Settings, Volume2, VolumeX, Maximize2 } from 'lucide-react';
import {
  CareerFixture,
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
  homeTeam: TeamData;
  awayTeam: TeamData;
  settings: MatchSettings;
  startInPenalties?: boolean;
  context:
    | { kind: 'kickoff' }
    | { kind: 'tournament'; matchId: string }
    | { kind: 'career'; fixtureId: string };
}

export const App: React.FC = () => {
  const [screen, setScreen] = useState<ScreenId>('home');
  const [save, setSave] = useState<SaveData>(() => createDefaultSave());
  const [activeMatch, setActiveMatch] = useState<ActiveMatch | null>(null);
  const [toast, setToast] = useState<string | null>(null);
  const [isDesktopApp, setIsDesktopApp] = useState(false);

  const notify = useCallback((msg: string) => {
    setToast(msg);
    window.setTimeout(() => setToast((cur) => (cur === msg ? null : cur)), 3200);
  }, []);

  const commitSave = useCallback((updater: (prev: SaveData) => SaveData) => {
    setSave((prev) => {
      const next = updater(prev);
      void persistSaveData(next);
      return next;
    });
  }, []);

  useEffect(() => {
    void loadSaveData().then((loaded) => {
      setSave(loaded);
      soundEngine.applySettings(loaded.settings);
    });
    if (window.fifaDesktop?.isDesktop) {
      setIsDesktopApp(true);
      return window.fifaDesktop.onMenuAction((action) => {
        if (action === 'home') { setActiveMatch(null); setScreen('home'); }
        else if (action === 'kickoff') { setActiveMatch(null); setScreen('kickoff'); }
        else if (action === 'tournament') { setActiveMatch(null); setScreen('tournament'); }
        else if (action === 'career') { setActiveMatch(null); setScreen('career'); }
        else if (action === 'skills') { setActiveMatch(null); setScreen('skills'); }
        else if (action === 'settings' || action === 'controls') { setActiveMatch(null); setScreen('settings'); }
        else if (action === 'penalties') {
          const ms: MatchSettings = {
            difficulty: save.settings.defaultDifficulty,
            halfLengthMinutes: 2,
            timeOfDay: 'night',
            weather: 'clear',
            stadiumId: 'metlife',
            camera: 'tele',
            extraTime: false,
            penalties: true,
            controlSide: 'home',
          };
          setActiveMatch({ homeTeam: getTeamById('arg'), awayTeam: getTeamById('fra'), settings: ms, startInPenalties: true, context: { kind: 'kickoff' } });
          setScreen('match');
        } else if (action === 'mute') {
          commitSave((p) => {
            const nextSettings = { ...p.settings, muted: !p.settings.muted };
            soundEngine.applySettings(nextSettings);
            return { ...p, settings: nextSettings };
          });
        }
      });
    }
    return undefined;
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

  const applyCustomizations = (team: TeamData): TeamData => {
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
  };

  const handleStartKickOff = (home: TeamData, away: TeamData, settings: MatchSettings, startInPenalties = false) => {
    soundEngine.playUiClick();
    setActiveMatch({
      homeTeam: applyCustomizations(home),
      awayTeam: applyCustomizations(away),
      settings,
      startInPenalties,
      context: { kind: 'kickoff' },
    });
    setScreen('match');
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
    setActiveMatch({
      homeTeam: applyCustomizations(getTeamById(tm.homeTeamId)),
      awayTeam: applyCustomizations(getTeamById(tm.awayTeamId)),
      settings: ms,
      context: { kind: 'tournament', matchId: tm.id },
    });
    setScreen('match');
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
    setActiveMatch({
      homeTeam: getCareerTeam(save.career, fix.homeTeamId),
      awayTeam: getCareerTeam(save.career, fix.awayTeamId),
      settings: ms,
      context: { kind: 'career', fixtureId: fix.id },
    });
    setScreen('match');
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

  if (screen === 'match' && activeMatch) {
    return (
      <MatchView
        homeTeam={activeMatch.homeTeam}
        awayTeam={activeMatch.awayTeam}
        matchSettings={activeMatch.settings}
        appSettings={save.settings}
        startInPenalties={activeMatch.startInPenalties}
        onExit={() => {
          setActiveMatch(null);
          setScreen(activeMatch.context.kind === 'tournament' ? 'tournament' : activeMatch.context.kind === 'career' ? 'career' : 'home');
        }}
        onFinishMatch={handleFinishMatch}
        onToggleMute={handleToggleMute}
      />
    );
  }

  return (
    <div className="app-shell">
      <img src="./assets/hero_stadium.jpg" alt="" className="backdrop-image" aria-hidden="true" />
      <div className="backdrop-scrim" aria-hidden="true" />

      <div className="screen-layer">
        <header className="top-bar">
          <div className="brand-lockup" onClick={() => go('home')} style={{ cursor: 'pointer' }}>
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
              onResetAll={() => {
                void clearSaveData();
                const fresh = createDefaultSave();
                soundEngine.applySettings(fresh.settings);
                setSave(fresh);
              }}
              onNotify={notify}
            />
          )}
        </main>
      </div>

      {toast && <div className="toast" role="status">{toast}</div>}
    </div>
  );
};
export default App;
