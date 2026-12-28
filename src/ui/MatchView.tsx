import React, { useEffect, useRef, useState } from 'react';
import { Pause, Play, Camera, Volume2, VolumeX, FastForward, RotateCcw, ArrowRightLeft } from 'lucide-react';
import {
  CameraMode,
  GameSettings,
  MatchResultSummary,
  MatchSettings,
  MatchState,
  TeamData,
  TeamTactics,
} from '../game/types';
import {
  buildMatchSummary,
  createMatchState,
  skipReplay,
  startInstantReplay,
  startPenaltyShootout,
  startSecondHalf,
  stepMatch,
  substitutePlayer,
  updateTeamTacticsInMatch,
} from '../game/engine';
import { MAX_SUBS, PITCH } from '../game/constants';
import { getStadiumById } from '../data/stadiums';
import { FORMATION_LIST, FORMATIONS } from '../data/formations';
import { StadiumRenderer } from '../render/StadiumRenderer';
import { InputManager } from '../render/inputManager';
import { getKeyBindings } from '../render/keyBindings';
import { soundEngine } from '../audio/soundEngine';

interface MatchViewProps {
  homeTeam: TeamData;
  awayTeam: TeamData;
  matchSettings: MatchSettings;
  appSettings: GameSettings;
  startInPenalties?: boolean;
  onExit: () => void;
  onFinishMatch: (summary: MatchResultSummary) => void;
  onToggleMute: () => void;
  /** Menu command (Electron menu): each new `seq` toggles pause or cycles the camera once. */
  command?: { type: 'pause' | 'camera'; seq: number };
}

const CAMERA_CYCLE: CameraMode[] = ['tele', 'dynamic', 'pro', 'tactical'];

/** Match-clock second at which the current period ends (mirrors the check in engine stepMatch). */
function periodEndSeconds(s: MatchState): number {
  return s.period === 1
    ? (45 + Math.ceil(s.stoppageMinutes)) * 60
    : s.period === 2
    ? (90 + Math.ceil(s.stoppageMinutes)) * 60
    : s.period === 3
    ? (105 + Math.ceil(s.stoppageMinutes * 0.5)) * 60
    : (120 + Math.ceil(s.stoppageMinutes * 0.5)) * 60;
}

export const MatchView: React.FC<MatchViewProps> = ({
  homeTeam,
  awayTeam,
  matchSettings,
  appSettings,
  startInPenalties = false,
  onExit,
  onFinishMatch,
  onToggleMute,
  command,
}) => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef<MatchState | null>(null);
  const rendererRef = useRef<StadiumRenderer | null>(null);
  const inputRef = useRef<InputManager | null>(null);
  const pausedRef = useRef(false);
  const finishedSentRef = useRef(false);
  const resultSentRef = useRef(false);
  const lastCommandSeqRef = useRef<number | undefined>(command?.seq);

  const [paused, setPaused] = useState(false);
  const [cameraMode, setCameraMode] = useState<CameraMode>(matchSettings.camera);
  const [pauseTab, setPauseTab] = useState<'menu' | 'subs' | 'tactics' | 'controls'>('menu');
  const [subOutId, setSubOutId] = useState<string>('');
  const [subInId, setSubInId] = useState<string>('');
  const [subMessage, setSubMessage] = useState<string | null>(null);
  const [webglError, setWebglError] = useState<string | null>(null);
  const [, setHudTick] = useState(0);

  const cameraRef = useRef<CameraMode>(cameraMode);
  cameraRef.current = cameraMode;
  const keyLabels = getKeyBindings(appSettings.controlScheme).labels;
  pausedRef.current = paused;

  useEffect(() => {
    const ms = createMatchState(homeTeam, awayTeam, { ...matchSettings, assistLevel: appSettings.assistLevel }, Date.now(), appSettings.colorblindSafeKits);
    if (startInPenalties) {
      startPenaltyShootout(ms);
    }
    stateRef.current = ms;
    finishedSentRef.current = false;
    resultSentRef.current = false;

    const input = new InputManager();
    input.setScheme(appSettings.controlScheme);
    input.attach({
      onPause: () => {
        const cur = stateRef.current;
        if (!cur || cur.phase === 'fulltime') return;
        setPaused((p) => !p);
      },
      onCamera: () => {
        setCameraMode((prev) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(prev) + 1) % CAMERA_CYCLE.length]);
      },
    });
    inputRef.current = input;

    soundEngine.applySettings(appSettings);
    soundEngine.startCrowdAmbience();

    if (mountRef.current) {
      try {
        const stadium = getStadiumById(matchSettings.stadiumId);
        rendererRef.current = new StadiumRenderer(
          mountRef.current,
          stadium,
          matchSettings.timeOfDay,
          matchSettings.weather,
          appSettings.graphicsQuality,
        );
      } catch (err) {
        setWebglError(`3D Renderer fallback active: ${err instanceof Error ? err.message : String(err)}`);
      }
    }

    const onResize = () => rendererRef.current?.resize();
    window.addEventListener('resize', onResize);

    // Expose safe debug hook for QA verification (read-only snapshot + skip/test helpers)
    (window as unknown as Record<string, unknown>).__FIFA_MATCH_DEBUG__ = {
      getState: () => {
        const s = stateRef.current;
        if (!s) return null;
        return {
          phase: s.phase,
          period: s.period,
          clockSeconds: s.clockSeconds,
          matchMinute: s.matchMinute,
          homeScore: s.homeScore,
          awayScore: s.awayScore,
          ball: s.ball.pos,
          controlledPlayerId: s.controlledPlayerId,
          homeSubsUsed: s.homeSubsUsed,
          camera: cameraRef.current,
          playersCount: s.players.filter((p) => !p.redCarded && !p.subbedOut).length,
          stats: s.stats,
          penaltyShootout: s.penaltyShootout,
        };
      },
    };

    let rafId = 0;
    let lastTime = performance.now();
    let hudAccum = 0;

    const loop = (now: number) => {
      const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
      lastTime = now;

      const s = stateRef.current;
      if (pausedRef.current) {
        // Keep polling the gamepad Start button so it can resume play.
        input.pollSystemButtons();
      }
      if (s && !pausedRef.current) {
        const inp = input.sample(dt);
        stepMatch(s, dt, inp);

        if (s.audioQueue.length > 0) {
          soundEngine.playEvents(s.audioQueue.splice(0, s.audioQueue.length));
        }

        if (s.phase === 'fulltime' && !finishedSentRef.current) {
          // Wait for user button on summary overlay
          finishedSentRef.current = true;
          setHudTick((t) => t + 1);
        }
      }

      if (s && rendererRef.current) {
        rendererRef.current.syncAndRender(s, cameraRef.current, dt);
      }

      hudAccum += dt;
      if (hudAccum >= 0.08) {
        hudAccum = 0;
        setHudTick((t) => t + 1);
      }

      rafId = requestAnimationFrame(loop);
    };

    rafId = requestAnimationFrame(loop);

    return () => {
      cancelAnimationFrame(rafId);
      window.removeEventListener('resize', onResize);
      input.detach();
      inputRef.current = null;
      soundEngine.stopCrowd();
      rendererRef.current?.dispose();
      rendererRef.current = null;
      delete (window as unknown as Record<string, unknown>).__FIFA_MATCH_DEBUG__;
    };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    soundEngine.applySettings(appSettings);
  }, [appSettings]);

  // Electron menu commands (Game > Pause / Resume, View > Cycle Camera).
  useEffect(() => {
    if (!command || command.seq === lastCommandSeqRef.current) return;
    lastCommandSeqRef.current = command.seq;
    if (command.type === 'pause') {
      const cur = stateRef.current;
      if (!cur || cur.phase === 'fulltime') return;
      setPaused((p) => !p);
    } else if (command.type === 'camera') {
      setCameraMode((prev) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(prev) + 1) % CAMERA_CYCLE.length]);
    }
  }, [command?.seq, command?.type]); // eslint-disable-line react-hooks/exhaustive-deps

  // Gameplay input is off while the pause menu or a break/full-time overlay is shown, so keys
  // used in menus keep their default behaviour and never leak into play on resume.
  const curPhase = stateRef.current?.phase;
  const inputEnabled = !paused && curPhase !== 'halftime' && curPhase !== 'extra-time-break' && curPhase !== 'fulltime';
  useEffect(() => {
    inputRef.current?.setEnabled(inputEnabled);
  }, [inputEnabled]);

  const sendResultOnce = (sum: MatchResultSummary) => {
    if (resultSentRef.current) return;
    resultSentRef.current = true;
    onFinishMatch(sum);
  };

  const s = stateRef.current;
  if (!s) {
    // Render the mount point on the first pass so the setup effect can build the 3D renderer.
    return (
      <div className="match-container" data-testid="match-view">
        <div className="webgl-mount" ref={mountRef} />
      </div>
    );
  }

  const controlled = s.players.find((p) => p.id === s.controlledPlayerId);
  const homePossTotal = s.stats.home.possessionTime + s.stats.away.possessionTime;
  const homePossPct = homePossTotal > 0 ? Math.round((s.stats.home.possessionTime / homePossTotal) * 100) : 50;
  const displayMin = String(Math.min(120, Math.floor(s.clockSeconds / 60))).padStart(2, '0');
  const displaySec = String(Math.floor(s.clockSeconds % 60)).padStart(2, '0');
  const stoppageDisplay =
    (s.period === 1 && s.matchMinute >= 45) || (s.period === 2 && s.matchMinute >= 90)
      ? `+${Math.max(1, Math.ceil(s.stoppageMinutes))}`
      : null;

  const summary = s.phase === 'fulltime' ? buildMatchSummary(s) : null;
  const userSide: 'home' | 'away' = s.settings.controlSide === 'away' ? 'away' : 'home';
  const userActivePlayers = s.players.filter((p) => p.team === userSide && !p.subbedOut && !p.redCarded);
  const userBench = userSide === 'home' ? s.homeBench : s.awayBench;
  const userSubsUsed = userSide === 'home' ? s.homeSubsUsed : s.awaySubsUsed;
  const userTactics: TeamTactics = userSide === 'home' ? s.homeTactics : s.awayTactics;

  const handleSub = () => {
    if (!subOutId || !subInId) {
      setSubMessage('Select both an on-pitch player and a bench substitute.');
      return;
    }
    const res = substitutePlayer(s, userSide, subOutId, subInId);
    if (res.ok) {
      setSubMessage('Substitution confirmed.');
      setSubOutId('');
      setSubInId('');
      setHudTick((t) => t + 1);
    } else {
      setSubMessage(res.reason || 'Unable to make substitution.');
    }
  };

  return (
    <div className="match-container" data-testid="match-view">
      <div className="webgl-mount" ref={mountRef} />
      {webglError && (
        <div className="toast" style={{ bottom: 80, left: 20, right: 'auto' }}>
          {webglError}
        </div>
      )}

      {/* Broadcast Scorebug */}
      <div className="scorebug" data-testid="scorebug">
        <div className="sb-team">
          <span className="sb-swatch" style={{ background: s.homeKit.primary }} />
          <span>{s.homeTeam.shortName}</span>
        </div>
        <div className="sb-score" data-testid="score-display">
          <span>{s.homeScore}</span>
          <span style={{ opacity: 0.4 }}>–</span>
          <span>{s.awayScore}</span>
        </div>
        <div className="sb-team">
          <span>{s.awayTeam.shortName}</span>
          <span className="sb-swatch" style={{ background: s.awayKit.primary }} />
        </div>
        <div className="sb-clock" data-testid="match-clock">
          {s.phase === 'penalty-shootout' ? 'PEN' : `${displayMin}:${displaySec}`}
        </div>
        {stoppageDisplay && <div className="sb-stoppage">{stoppageDisplay}</div>}
      </div>

      {/* Top Right Quick Controls */}
      <div className="hud-top-right">
        <button
          id="btn-cycle-camera"
          className="hud-chip"
          onClick={() => setCameraMode((prev) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(prev) + 1) % CAMERA_CYCLE.length])}
          title="Cycle Camera (C)"
        >
          <Camera size={14} /> {cameraMode.toUpperCase()}
        </button>
        <button id="btn-mute-match" className="hud-chip" onClick={onToggleMute} title="Toggle Mute">
          {appSettings.muted ? <VolumeX size={14} /> : <Volume2 size={14} />}
        </button>
        <button
          id="btn-pause-match"
          className="hud-chip"
          onClick={() => setPaused((p) => !p)}
          title="Pause (P / Esc)"
        >
          {paused ? <Play size={14} /> : <Pause size={14} />} {paused ? 'RESUME' : 'PAUSE'}
        </button>
      </div>

      {/* Controls Hint Pill */}
      {appSettings.showControlsHint && s.phase !== 'fulltime' && s.phase !== 'penalty-shootout' && (
        <div className="controls-bar">
          <span><span className="kbd">{keyLabels.move}</span>Move</span>
          <span><span className="kbd">{keyLabels.sprint}</span>Sprint</span>
          <span><span className="kbd">{keyLabels.pass.split(' / ')[0]}</span>Pass</span>
          <span><span className="kbd">{keyLabels.shoot.replace(' / ', '/')}</span>Shoot</span>
          <span><span className="kbd">{keyLabels.through.split(' / ')[0]}</span>Through/Slide</span>
          <span><span className="kbd">{keyLabels.lob.split(' / ')[0]}</span>Lob/Cross</span>
          <span><span className="kbd">{keyLabels.switchPlayer.split(' / ')[0]}</span>Switch</span>
          <span><span className="kbd">{keyLabels.finesse}</span>Finesse</span>
          <span><span className="kbd">C</span>Cam</span>
        </div>
      )}

      {/* Match Banner (Goal, Kickoff, Set Piece, HT, FT) */}
      {s.bannerText && s.phase !== 'fulltime' && s.phase !== 'halftime' && s.phase !== 'extra-time-break' && (
        <div className="match-banner" data-testid="match-banner">
          <h2>{s.bannerText}</h2>
          {s.bannerSubtext && <p>{s.bannerSubtext}</p>}
        </div>
      )}

      {/* Instant Replay Watermark */}
      {s.phase === 'replay' && (
        <div className="match-banner" style={{ top: '12%', padding: '8px 26px', pointerEvents: 'auto' }}>
          <h2 style={{ fontSize: 28 }}>INSTANT REPLAY · SLOW MO</h2>
          <button id="btn-skip-replay" className="btn btn-sm btn-gold" style={{ marginTop: 8 }} onClick={() => { skipReplay(s); setHudTick((t) => t + 1); }}>
            Skip Replay
          </button>
        </div>
      )}

      {/* Penalty Shootout HUD */}
      {s.phase === 'penalty-shootout' && s.penaltyShootout && (
        <>
          <div className="penalty-reticle">
            <div
              className="penalty-dot"
              style={{
                left: `${50 + s.penaltyShootout.aimX * 44}%`,
                top: `${Math.max(10, 95 - s.penaltyShootout.aimY * 82)}%`,
              }}
            />
          </div>
          <div
            className="panel"
            style={{
              position: 'absolute',
              bottom: 18,
              left: '50%',
              transform: 'translateX(-50%)',
              padding: '12px 22px',
              minWidth: 360,
              textAlign: 'center',
              zIndex: 14,
            }}
          >
            <div className="display-font" style={{ fontSize: 22, color: 'var(--gold)' }}>
              PENALTY SHOOTOUT · {s.homeTeam.shortName} {s.penaltyShootout.homeScore} – {s.penaltyShootout.awayScore} {s.awayTeam.shortName}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>
              Round {s.penaltyShootout.round} · {s.penaltyShootout.turn === 'home' ? s.homeTeam.name : s.awayTeam.name} kicking
              {s.penaltyShootout.lastResult ? ` — ${s.penaltyShootout.lastResult.toUpperCase()}!` : ` · Aim with ${keyLabels.move}, Shoot with ${keyLabels.shoot}`}
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 18, marginTop: 8 }}>
              {(['home', 'away'] as const).map((side) => (
                <div key={side} style={{ display: 'flex', alignItems: 'center', gap: 5 }}>
                  <span style={{ fontSize: 11, fontWeight: 700, marginRight: 4 }}>
                    {side === 'home' ? s.homeTeam.shortName : s.awayTeam.shortName}
                  </span>
                  {s.penaltyShootout!.kicks
                    .filter((k) => k.team === side)
                    .map((k, idx) => (
                      <span
                        key={idx}
                        style={{
                          width: 11,
                          height: 11,
                          borderRadius: '50%',
                          background: k.scored ? 'var(--emerald)' : 'var(--crimson)',
                          display: 'inline-block',
                        }}
                      />
                    ))}
                </div>
              ))}
            </div>
          </div>
        </>
      )}

      {/* Controlled Player Pill */}
      {controlled && s.phase !== 'penalty-shootout' && s.phase !== 'fulltime' && (
        <div className="player-pill">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', gap: 10 }}>
            <span className="display-font" style={{ fontSize: 20, fontWeight: 700 }}>
              #{controlled.data.shirtNumber} {controlled.data.name}
            </span>
            <span style={{ fontSize: 11, color: 'var(--gold)', fontWeight: 700 }}>{controlled.data.subPosition}</span>
          </div>
          <div className="stamina-bar">
            <div
              className="stamina-fill"
              style={{
                width: `${Math.round(controlled.stamina)}%`,
                background: controlled.stamina > 50 ? 'var(--emerald)' : controlled.stamina > 25 ? 'var(--amber)' : 'var(--crimson)',
              }}
            />
          </div>
          {s.chargePower > 0.04 && (
            <div className="stamina-bar" style={{ marginTop: 4 }}>
              <div
                style={{
                  height: '100%',
                  width: `${Math.round(s.chargePower * 100)}%`,
                  background: s.chargePower > 0.85 ? 'var(--crimson)' : 'var(--gold)',
                }}
              />
            </div>
          )}
        </div>
      )}

      {/* Live Radar Minimap */}
      {appSettings.showRadar && s.phase !== 'penalty-shootout' && s.phase !== 'fulltime' && (
        <div className="radar-wrap">
          <svg width={210} height={106} viewBox={`-${PITCH.HALF_LENGTH + 2} -${PITCH.HALF_WIDTH + 2} ${PITCH.LENGTH + 4} ${PITCH.WIDTH + 4}`}>
            <rect x={-PITCH.HALF_LENGTH} y={-PITCH.HALF_WIDTH} width={PITCH.LENGTH} height={PITCH.WIDTH} fill="none" stroke="rgba(255,255,255,0.45)" strokeWidth={1.2} />
            <line x1={0} y1={-PITCH.HALF_WIDTH} x2={0} y2={PITCH.HALF_WIDTH} stroke="rgba(255,255,255,0.38)" strokeWidth={1} />
            <circle cx={0} cy={0} r={9.15} fill="none" stroke="rgba(255,255,255,0.35)" strokeWidth={1} />
            {s.players.filter((p) => !p.redCarded && !p.subbedOut).map((p) => (
              <circle
                key={p.id}
                cx={p.pos.x}
                cy={p.pos.z}
                r={p.isControlled ? 2.6 : 1.9}
                fill={p.team === 'home' ? s.homeKit.primary : s.awayKit.primary}
                stroke={p.isControlled ? '#facc15' : '#0b1116'}
                strokeWidth={p.isControlled ? 1.1 : 0.5}
              />
            ))}
            <circle cx={s.ball.pos.x} cy={s.ball.pos.z} r={1.65} fill="#ffffff" stroke="#000" strokeWidth={0.5} />
          </svg>
        </div>
      )}

      {/* Broadcast Commentary */}
      {appSettings.showCommentary && s.commentary.length > 0 && s.phase !== 'fulltime' && (
        <div className="commentary-box" data-testid="commentary-ticker">
          <div style={{ fontSize: 10.5, letterSpacing: '0.1em', color: 'var(--gold)', fontWeight: 700, marginBottom: 2 }}>
            {s.commentary[0].minute}' · LIVE COMMENTARY
          </div>
          {s.commentary[0].text}
        </div>
      )}

      {/* Halftime / Extra Time Overlay */}
      {(s.phase === 'halftime' || s.phase === 'extra-time-break') && (
        <div className="modal-overlay">
          <div className="modal-card" style={{ maxWidth: 640, textAlign: 'center' }}>
            <h2 className="section-title" style={{ fontSize: 44, color: 'var(--gold)' }}>
              {s.phase === 'halftime' ? 'HALF TIME' : 'EXTRA TIME'}
            </h2>
            <div className="display-font" style={{ fontSize: 52, fontWeight: 700, margin: '8px 0 18px' }}>
              {s.homeTeam.shortName} {s.homeScore} – {s.awayScore} {s.awayTeam.shortName}
            </div>
            <div className="stat-compare-row">
              <strong>{homePossPct}%</strong>
              <div className="bar-track"><div className="bar-fill-left" style={{ width: `${homePossPct}%` }} /></div>
              <span style={{ color: 'var(--text-secondary)' }}>Possession</span>
              <div className="bar-track"><div className="bar-fill-right" style={{ width: `${100 - homePossPct}%` }} /></div>
              <strong>{100 - homePossPct}%</strong>
            </div>
            <div className="stat-compare-row">
              <strong>{s.stats.home.shots} ({s.stats.home.shotsOnTarget})</strong>
              <div className="bar-track"><div className="bar-fill-left" style={{ width: `${Math.min(100, s.stats.home.shots * 10)}%` }} /></div>
              <span style={{ color: 'var(--text-secondary)' }}>Shots (On Target)</span>
              <div className="bar-track"><div className="bar-fill-right" style={{ width: `${Math.min(100, s.stats.away.shots * 10)}%` }} /></div>
              <strong>{s.stats.away.shots} ({s.stats.away.shotsOnTarget})</strong>
            </div>
            <div style={{ display: 'flex', justifyContent: 'center', gap: 12, marginTop: 22 }}>
              <button
                id="btn-start-second-half"
                className="btn btn-primary btn-lg"
                onClick={() => { startSecondHalf(s); setHudTick((t) => t + 1); }}
              >
                <Play size={18} /> {s.phase === 'halftime' ? 'Start 2nd Half' : 'Start Extra Time'}
              </button>
              <button className="btn" onClick={() => { setPaused(true); setPauseTab('subs'); }}>
                <ArrowRightLeft size={16} /> Subs
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Pause Menu Modal */}
      {paused && s.phase !== 'fulltime' && (
        <div className="modal-overlay" data-testid="pause-modal">
          <div className="modal-card">
            <div className="section-header" style={{ marginBottom: 14 }}>
              <div>
                <h2 className="section-title">Match Paused</h2>
                <div className="section-subtitle">{s.homeTeam.name} {s.homeScore} – {s.awayScore} {s.awayTeam.name} ({displayMin}')</div>
              </div>
              <button id="btn-resume-match" className="btn btn-primary" onClick={() => setPaused(false)}>
                <Play size={16} /> Resume
              </button>
            </div>

            <div className="tabs">
              {(['menu', 'subs', 'tactics', 'controls'] as const).map((t) => (
                <button key={t} className={`tab-btn ${pauseTab === t ? 'active' : ''}`} onClick={() => setPauseTab(t)}>
                  {t === 'menu' ? 'Overview' : t === 'subs' ? `Substitutions (${userSubsUsed}/${MAX_SUBS})` : t === 'tactics' ? 'Live Tactics' : 'Controls'}
                </button>
              ))}
            </div>

            {pauseTab === 'menu' && (
              <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                <button className="btn" onClick={() => { setPaused(false); startInstantReplay(s); }}>
                  <RotateCcw size={16} /> Watch Instant Replay (Last 5s)
                </button>
                <button className="btn" onClick={() => { setPaused(false); setCameraMode((prev) => CAMERA_CYCLE[(CAMERA_CYCLE.indexOf(prev) + 1) % CAMERA_CYCLE.length]); }}>
                  <Camera size={16} /> Camera Mode: {cameraMode.toUpperCase()}
                </button>
                <button className="btn" onClick={() => {
                  // Jump to the end of the current period (incl. stoppage); never rewind the clock.
                  s.clockSeconds = Math.max(s.clockSeconds, periodEndSeconds(s));
                  setPaused(false);
                }}>
                  <FastForward size={16} /> Skip to End of Half
                </button>
                <button id="btn-quit-match" className="btn btn-danger" onClick={onExit}>
                  Quit Match to Menu
                </button>
              </div>
            )}

            {pauseTab === 'subs' && (
              <div>
                <div className="grid-2">
                  <div className="field">
                    <label>Player Coming Off</label>
                    <select className="select" value={subOutId} onChange={(e) => setSubOutId(e.target.value)}>
                      <option value="">Select active player...</option>
                      {userActivePlayers.map((p) => (
                        <option key={p.id} value={p.id}>
                          #{p.data.shirtNumber} {p.data.name} ({p.data.subPosition}) · {Math.round(p.stamina)}% Fit
                        </option>
                      ))}
                    </select>
                  </div>
                  <div className="field">
                    <label>Substitute Coming On</label>
                    <select className="select" value={subInId} onChange={(e) => setSubInId(e.target.value)}>
                      <option value="">Select bench player...</option>
                      {userBench.map((b) => (
                        <option key={b.id} value={b.id}>
                          #{b.shirtNumber} {b.name} ({b.subPosition}) · {b.ovr} OVR
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <button className="btn btn-gold" onClick={handleSub} disabled={userSubsUsed >= MAX_SUBS}>
                  Confirm Substitution ({MAX_SUBS - userSubsUsed} remaining)
                </button>
                {subMessage && <div style={{ marginTop: 10, fontSize: 13, color: 'var(--gold)' }}>{subMessage}</div>}
              </div>
            )}

            {pauseTab === 'tactics' && (
              <div className="grid-2">
                <div className="field">
                  <label>Formation</label>
                  <select
                    className="select"
                    value={userTactics.formation}
                    onChange={(e) => {
                      updateTeamTacticsInMatch(s, userSide, { ...userTactics, formation: e.target.value as TeamTactics['formation'] });
                      setHudTick((t) => t + 1);
                    }}
                  >
                    {FORMATION_LIST.map((f) => (
                      <option key={f} value={f}>{FORMATIONS[f].label}</option>
                    ))}
                  </select>
                </div>
                <div className="field">
                  <label>Defensive Style</label>
                  <select
                    className="select"
                    value={userTactics.defensiveStyle}
                    onChange={(e) => {
                      updateTeamTacticsInMatch(s, userSide, { ...userTactics, defensiveStyle: e.target.value as TeamTactics['defensiveStyle'] });
                      setHudTick((t) => t + 1);
                    }}
                  >
                    <option value="low-block">Low Block</option>
                    <option value="balanced">Balanced</option>
                    <option value="high-press">High Press</option>
                  </select>
                </div>
                <div className="field">
                  <label>Attacking Style</label>
                  <select
                    className="select"
                    value={userTactics.attackingStyle}
                    onChange={(e) => {
                      updateTeamTacticsInMatch(s, userSide, { ...userTactics, attackingStyle: e.target.value as TeamTactics['attackingStyle'] });
                      setHudTick((t) => t + 1);
                    }}
                  >
                    <option value="possession">Possession</option>
                    <option value="balanced">Balanced</option>
                    <option value="counter">Counter Attack</option>
                    <option value="wing-play">Wing Play</option>
                  </select>
                </div>
                <div className="field">
                  <label>Pressing Intensity ({userTactics.pressing})</label>
                  <input
                    type="range"
                    min={20}
                    max={95}
                    value={userTactics.pressing}
                    onChange={(e) => {
                      updateTeamTacticsInMatch(s, userSide, { ...userTactics, pressing: Number(e.target.value) });
                      setHudTick((t) => t + 1);
                    }}
                  />
                </div>
              </div>
            )}

            {pauseTab === 'controls' && (
              <table className="data-table">
                <thead>
                  <tr><th>Action</th><th>Keyboard</th><th>Gamepad</th></tr>
                </thead>
                <tbody>
                  <tr><td>Move / Aim</td><td>{keyLabels.move}</td><td>Left Stick</td></tr>
                  <tr><td>Sprint</td><td>{keyLabels.sprint}</td><td>RT</td></tr>
                  <tr><td>Short Pass / Switch</td><td>{keyLabels.pass}</td><td>A</td></tr>
                  <tr><td>Shoot (Hold Power) / Tackle</td><td>{keyLabels.shoot}</td><td>B</td></tr>
                  <tr><td>Through Ball / Slide Tackle</td><td>{keyLabels.through}</td><td>Y</td></tr>
                  <tr><td>Lob / Cross</td><td>{keyLabels.lob}</td><td>X</td></tr>
                  <tr><td>Manual Player Switch</td><td>{keyLabels.switchPlayer}</td><td>LB</td></tr>
                  <tr><td>Finesse Shot / Chip Shot</td><td>{keyLabels.finesse} / {keyLabels.chip}</td><td>RB</td></tr>
                  <tr><td>Skill Move Burst</td><td>{keyLabels.skill}</td><td>RS Click</td></tr>
                  <tr><td>Cycle Camera / Pause</td><td>C / P or Esc</td><td>Start</td></tr>
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}

      {/* Post-Match Summary Modal */}
      {s.phase === 'fulltime' && summary && (
        <div className="modal-overlay" data-testid="post-match-modal">
          <div className="modal-card">
            <div style={{ textAlign: 'center', marginBottom: 18 }}>
              <div style={{ fontSize: 12, letterSpacing: '0.18em', color: 'var(--gold)', fontWeight: 700 }}>
                FULL TIME RESULT
              </div>
              <div className="display-font" style={{ fontSize: 54, fontWeight: 700 }}>
                {s.homeTeam.shortName} {summary.homeScore} – {summary.awayScore} {s.awayTeam.shortName}
              </div>
              {summary.homePenScore !== undefined && summary.awayPenScore !== undefined && (
                <div style={{ color: 'var(--gold)', fontWeight: 600 }}>
                  Penalties: {summary.homePenScore} – {summary.awayPenScore}
                </div>
              )}
              <div style={{ fontSize: 13, color: 'var(--text-secondary)', marginTop: 6 }}>
                Man of the Match: <strong style={{ color: 'var(--text-primary)' }}>{summary.motmName}</strong> ({summary.motmRating.toFixed(1)})
              </div>
            </div>

            {summary.scorers.length > 0 && (
              <div style={{ textAlign: 'center', marginBottom: 16, fontSize: 12.5, color: 'var(--text-secondary)' }}>
                {summary.scorers.map((sc, i) => (
                  <span key={i} style={{ margin: '0 8px' }}>
                    {sc.playerName} {sc.minute}' ({sc.team === 'home' ? s.homeTeam.shortName : s.awayTeam.shortName})
                  </span>
                ))}
              </div>
            )}

            <div style={{ marginBottom: 20 }}>
              {[
                ['Possession', `${homePossPct}%`, `${100 - homePossPct}%`, homePossPct, 100 - homePossPct],
                ['Shots', summary.stats.home.shots, summary.stats.away.shots, summary.stats.home.shots, summary.stats.away.shots],
                ['On Target', summary.stats.home.shotsOnTarget, summary.stats.away.shotsOnTarget, summary.stats.home.shotsOnTarget, summary.stats.away.shotsOnTarget],
                ['xG', summary.stats.home.xg.toFixed(2), summary.stats.away.xg.toFixed(2), summary.stats.home.xg, summary.stats.away.xg],
                ['Passes', `${summary.stats.home.passesCompleted}/${summary.stats.home.passesAttempted}`, `${summary.stats.away.passesCompleted}/${summary.stats.away.passesAttempted}`, summary.stats.home.passesCompleted, summary.stats.away.passesCompleted],
                ['Tackles', summary.stats.home.tackles, summary.stats.away.tackles, summary.stats.home.tackles, summary.stats.away.tackles],
                ['Fouls / Cards', `${summary.stats.home.fouls} (${summary.stats.home.yellowCards}Y/${summary.stats.home.redCards}R)`, `${summary.stats.away.fouls} (${summary.stats.away.yellowCards}Y/${summary.stats.away.redCards}R)`, summary.stats.home.fouls, summary.stats.away.fouls],
                ['Corners', summary.stats.home.corners, summary.stats.away.corners, summary.stats.home.corners, summary.stats.away.corners],
                ['Offsides', summary.stats.home.offsides, summary.stats.away.offsides, summary.stats.home.offsides, summary.stats.away.offsides],
                ['Saves', summary.stats.home.saves, summary.stats.away.saves, summary.stats.home.saves, summary.stats.away.saves],
              ].map(([label, lv, rv, ln, rn]) => {
                const total = Math.max(1, Number(ln) + Number(rn));
                return (
                  <div key={String(label)} className="stat-compare-row">
                    <strong>{lv}</strong>
                    <div className="bar-track"><div className="bar-fill-left" style={{ width: `${(Number(ln) / total) * 100}%` }} /></div>
                    <span style={{ textAlign: 'center', color: 'var(--text-secondary)', fontSize: 12 }}>{label}</span>
                    <div className="bar-track"><div className="bar-fill-right" style={{ width: `${(Number(rn) / total) * 100}%` }} /></div>
                    <strong style={{ textAlign: 'right' }}>{rv}</strong>
                  </div>
                );
              })}
            </div>

            <div style={{ display: 'flex', justifyContent: 'center', gap: 12 }}>
              <button
                id="btn-finish-match"
                className="btn btn-primary btn-lg"
                onClick={() => sendResultOnce(summary)}
              >
                Continue
              </button>
              <button className="btn" onClick={() => sendResultOnce(summary)}>Main Menu</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
