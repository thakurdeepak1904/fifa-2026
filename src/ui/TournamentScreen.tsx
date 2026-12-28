import React, { useState } from 'react';
import { Trophy, Play, FastForward, Trash2 } from 'lucide-react';
import { TournamentMatch, TournamentState } from '../game/types';
import { NATIONAL_TEAMS, getTeamById } from '../data/teams';
import {
  computeGroupStandings,
  createTournament,
  getNextUserTournamentMatch,
  simulateAllPendingInStage,
  simulateCurrentStageOthers,
  simulateTournamentMatch,
} from '../modes/tournament';

interface TournamentScreenProps {
  tournament: TournamentState | null;
  onUpdateTournament: (t: TournamentState | null) => void;
  onPlayMatch: (match: TournamentMatch) => void;
}

export const TournamentScreen: React.FC<TournamentScreenProps> = ({
  tournament,
  onUpdateTournament,
  onPlayMatch,
}) => {
  const [selectedTeamId, setSelectedTeamId] = useState('arg');
  const [format, setFormat] = useState<16 | 32>(16);
  const [tab, setTab] = useState<'groups' | 'knockout' | 'stats'>('groups');

  if (!tournament) {
    return (
      <div className="grid-2" style={{ alignItems: 'center', maxWidth: 1080, margin: '0 auto' }}>
        <div className="panel" style={{ padding: 28 }}>
          <h1 className="section-title" style={{ fontSize: 42, color: 'var(--gold)' }}>World Cup 2026</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.55, margin: '10px 0 22px' }}>
            Lead your nation through the North America 2026 group stage and knockout bracket. Full tiebreakers (Points, GD, GF, Head-to-Head), Golden Boot tracking, and championship celebration.
          </p>
          <div className="field">
            <label>Tournament Format</label>
            <div style={{ display: 'flex', gap: 10 }}>
              <button className={`btn ${format === 16 ? 'btn-gold' : ''}`} onClick={() => setFormat(16)}>16 Teams (4 Groups)</button>
              <button className={`btn ${format === 32 ? 'btn-gold' : ''}`} onClick={() => setFormat(32)}>32 Teams (8 Groups)</button>
            </div>
          </div>
          <div className="field">
            <label>Select Your Nation</label>
            <select className="select" value={selectedTeamId} onChange={(e) => setSelectedTeamId(e.target.value)}>
              {NATIONAL_TEAMS.map((t) => (
                <option key={t.id} value={t.id}>{t.name} ({t.ovr} OVR · {t.region})</option>
              ))}
            </select>
          </div>
          <button
            id="btn-create-tournament"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: 10 }}
            onClick={() => onUpdateTournament(createTournament(selectedTeamId, format))}
          >
            <Trophy size={18} /> Start World Cup 2026
          </button>
        </div>
        <div className="panel" style={{ padding: 0, overflow: 'hidden' }}>
          <img
            src="./assets/cup_trophy.jpg"
            alt="Championship gold trophy"
            style={{ width: '100%', height: 390, objectFit: 'cover', display: 'block' }}
          />
        </div>
      </div>
    );
  }

  const nextMatch = getNextUserTournamentMatch(tournament);
  const groupNames = Object.keys(tournament.groups).sort();
  const topScorers = Object.values(tournament.topScorers).sort((a, b) => b.goals - a.goals).slice(0, 12);
  const cleanSheets = Object.values(tournament.cleanSheets).sort((a, b) => b.count - a.count).slice(0, 8);
  const stageLabels: Record<TournamentState['currentStage'], string> = {
    group: 'Group Stage',
    r16: 'Round of 16',
    qf: 'Quarterfinals',
    sf: 'Semifinals',
    third: 'Third Place',
    final: 'Finals',
    complete: 'Tournament Complete',
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">{tournament.name}</h1>
          <div className="section-subtitle">
            Stage: <strong style={{ color: 'var(--gold)' }}>{stageLabels[tournament.currentStage]}</strong> · Managing {getTeamById(tournament.userTeamId).name}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {tournament.currentStage !== 'complete' && (
            <>
              <button
                id="btn-sim-others-wc"
                className="btn"
                onClick={() => onUpdateTournament(simulateCurrentStageOthers(tournament))}
              >
                <FastForward size={15} /> Sim Other Fixtures
              </button>
              <button
                id="btn-sim-stage-wc"
                className="btn btn-gold"
                onClick={() => onUpdateTournament(simulateAllPendingInStage(tournament))}
              >
                Sim Whole {stageLabels[tournament.currentStage]}
              </button>
            </>
          )}
          <button className="btn btn-danger" onClick={() => { if (window.confirm('Abandon this World Cup? All progress will be lost.')) onUpdateTournament(null); }}>
            <Trash2 size={15} /> New Tournament
          </button>
        </div>
      </div>

      {/* Champion Banner */}
      {tournament.currentStage === 'complete' && tournament.championId && (
        <div className="panel" style={{ marginBottom: 18, display: 'flex', alignItems: 'center', gap: 24, borderColor: 'var(--gold)' }}>
          <img src="./assets/cup_trophy.jpg" alt="Trophy" style={{ width: 120, height: 90, objectFit: 'cover', borderRadius: 8 }} />
          <div>
            <div style={{ fontSize: 12, color: 'var(--gold)', fontWeight: 700, letterSpacing: '0.14em' }}>WORLD CUP 2026 CHAMPIONS</div>
            <div className="display-font" style={{ fontSize: 44, fontWeight: 700 }}>{getTeamById(tournament.championId).name}</div>
            <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>
              Runner-Up: {tournament.runnerUpId ? getTeamById(tournament.runnerUpId).name : '—'} · 3rd Place: {tournament.thirdPlaceId ? getTeamById(tournament.thirdPlaceId).name : '—'}
            </div>
          </div>
        </div>
      )}

      {/* Next Fixture Action Strip */}
      {nextMatch && (
        <div className="panel" style={{ marginBottom: 18, display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 16 }}>
          <div>
            <div style={{ fontSize: 11, color: 'var(--gold)', fontWeight: 700, letterSpacing: '0.12em', textTransform: 'uppercase' }}>
              Next Match · {nextMatch.stage === 'group' ? `Group ${nextMatch.groupName} · MD ${nextMatch.matchday}` : nextMatch.stage.toUpperCase()}
            </div>
            <div className="display-font" style={{ fontSize: 30, fontWeight: 700 }}>
              {getTeamById(nextMatch.homeTeamId).name} vs {getTeamById(nextMatch.awayTeamId).name}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 10 }}>
            <button id="btn-sim-next-wc" className="btn" onClick={() => onUpdateTournament(simulateTournamentMatch(tournament, nextMatch.id))}>
              Quick Sim
            </button>
            <button id="btn-play-next-wc" className="btn btn-primary btn-lg" onClick={() => onPlayMatch(nextMatch)}>
              <Play size={18} /> Play Match
            </button>
          </div>
        </div>
      )}

      <div className="tabs">
        <button className={`tab-btn ${tab === 'groups' ? 'active' : ''}`} onClick={() => setTab('groups')}>Group Standings</button>
        <button className={`tab-btn ${tab === 'knockout' ? 'active' : ''}`} onClick={() => setTab('knockout')}>Knockout Bracket & Fixtures</button>
        <button className={`tab-btn ${tab === 'stats' ? 'active' : ''}`} onClick={() => setTab('stats')}>Golden Boot & Glove</button>
      </div>

      {tab === 'groups' && (
        <div className="grid-2">
          {groupNames.map((g) => {
            const rows = computeGroupStandings(tournament, g);
            return (
              <div key={g} className="panel">
                <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 10 }}>Group {g}</h3>
                <table className="data-table">
                  <thead>
                    <tr><th>Team</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GD</th><th>Pts</th></tr>
                  </thead>
                  <tbody>
                    {rows.map((r, i) => (
                      <tr key={r.teamId} className={r.teamId === tournament.userTeamId ? 'user-row' : ''}>
                        <td>
                          <span style={{ color: i < 2 ? 'var(--emerald)' : 'var(--text-muted)', marginRight: 6, fontWeight: 700 }}>{i + 1}</span>
                          {getTeamById(r.teamId).name}
                        </td>
                        <td>{r.played}</td>
                        <td>{r.won}</td>
                        <td>{r.drawn}</td>
                        <td>{r.lost}</td>
                        <td>{r.gd >= 0 ? `+${r.gd}` : r.gd}</td>
                        <td><strong>{r.points}</strong></td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'knockout' && (
        <div className="grid-2">
          {(['group', 'r16', 'qf', 'sf', 'third', 'final'] as const).map((st) => {
            const list = tournament.matches.filter((m) => m.stage === st);
            if (list.length === 0) return null;
            return (
              <div key={st} className="panel">
                <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 10 }}>{st === 'group' ? 'Group Matches' : st.toUpperCase()}</h3>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
                  {list.map((m) => (
                    <div key={m.id} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '7px 10px', background: 'rgba(255,255,255,0.03)', borderRadius: 6, fontSize: 13 }}>
                      <span>{getTeamById(m.homeTeamId).shortName} vs {getTeamById(m.awayTeamId).shortName}</span>
                      {m.played ? (
                        <strong style={{ color: 'var(--emerald)' }}>
                          {m.homeScore} – {m.awayScore}
                          {m.homePen !== undefined ? ` (${m.homePen}-${m.awayPen}p)` : ''}
                        </strong>
                      ) : (
                        <button className="btn btn-sm" onClick={() => onUpdateTournament(simulateTournamentMatch(tournament, m.id))}>Sim</button>
                      )}
                    </div>
                  ))}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {tab === 'stats' && (
        <div className="grid-2">
          <div className="panel">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 10 }}>Golden Boot</h3>
            {topScorers.length === 0 ? (
              <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>Play or simulate matches to populate top scorers.</div>
            ) : (
              <table className="data-table">
                <thead><tr><th>Player</th><th>Nation</th><th>Goals</th></tr></thead>
                <tbody>
                  {topScorers.map((s) => (
                    <tr key={s.playerId + s.name}>
                      <td>{s.name}</td>
                      <td>{getTeamById(s.teamId).shortName}</td>
                      <td><strong style={{ color: 'var(--gold)' }}>{s.goals}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
          <div className="panel">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 10 }}>Golden Glove (Clean Sheets)</h3>
            {cleanSheets.length === 0 ? (
              <div style={{ color: 'var(--text-secondary)', fontSize: 13 }}>No clean sheets recorded yet.</div>
            ) : (
              <table className="data-table">
                <thead><tr><th>Nation</th><th>Clean Sheets</th></tr></thead>
                <tbody>
                  {cleanSheets.map((c) => (
                    <tr key={c.teamId}>
                      <td>{getTeamById(c.teamId).name}</td>
                      <td><strong style={{ color: 'var(--emerald)' }}>{c.count}</strong></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
