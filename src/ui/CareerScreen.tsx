import React, { useState } from 'react';
import { Play, FastForward, Trash2, ArrowRightLeft, Dumbbell, Mail } from 'lucide-react';
import { CareerFixture, CareerState } from '../game/types';
import { CLUB_TEAMS } from '../data/teams';
import { FORMATIONS } from '../data/formations';
import {
  buyPlayerTransfer,
  computeCareerStandings,
  createCareer,
  getCareerTeam,
  promoteYouthProspect,
  runTrainingDrill,
  sellPlayerTransfer,
  setCareerLineup,
  setCareerStarter,
  simulateCareerMatchday,
  simulateOtherMatchdayFixtures,
  startNextCareerSeason,
} from '../modes/career';

interface CareerScreenProps {
  career: CareerState | null;
  onUpdateCareer: (c: CareerState | null) => void;
  onPlayFixture: (fixture: CareerFixture) => void;
  onNotify: (msg: string) => void;
}

export const CareerScreen: React.FC<CareerScreenProps> = ({
  career,
  onUpdateCareer,
  onPlayFixture,
  onNotify,
}) => {
  const [selectedClub, setSelectedClub] = useState('mad');
  const [managerName, setManagerName] = useState('Alex Mercer');
  const [tab, setTab] = useState<'overview' | 'lineup' | 'table' | 'transfers' | 'training' | 'youth' | 'inbox'>('overview');
  const [searchMarket, setSearchMarket] = useState('');
  const [trainFocus, setTrainFocus] = useState<'pace' | 'shooting' | 'passing' | 'dribbling' | 'defending' | 'fitness'>('shooting');

  if (!career) {
    return (
      <div className="grid-2" style={{ alignItems: 'center', maxWidth: 1080, margin: '0 auto' }}>
        <div className="panel" style={{ padding: 28 }}>
          <h1 className="section-title" style={{ fontSize: 42, color: 'var(--gold)' }}>Career Mode</h1>
          <p style={{ color: 'var(--text-secondary)', fontSize: 14, lineHeight: 1.55, margin: '10px 0 20px' }}>
            Take charge of an elite club across multi-season Super League campaigns. Negotiate transfers, manage budgets and fitness, train rising stars, promote youth academy prospects, and hit board objectives.
          </p>
          <div className="field">
            <label>Manager Name</label>
            <input className="input" value={managerName} onChange={(e) => setManagerName(e.target.value)} />
          </div>
          <div className="field">
            <label>Choose Your Club</label>
            <select className="select" value={selectedClub} onChange={(e) => setSelectedClub(e.target.value)}>
              {CLUB_TEAMS.map((c) => (
                <option key={c.id} value={c.id}>{c.name} ({c.ovr} OVR · €{c.budget}M Budget)</option>
              ))}
            </select>
          </div>
          <button
            id="btn-create-career"
            className="btn btn-primary btn-lg"
            style={{ width: '100%', marginTop: 10 }}
            onClick={() => onUpdateCareer(createCareer(selectedClub, managerName))}
          >
            Sign Manager Contract
          </button>
        </div>
        <div className="panel" style={{ padding: 0, overflow: 'hidden' }}>
          <img
            src="./assets/manager_tunnel.jpg"
            alt="Stadium manager tunnel"
            style={{ width: '100%', height: 390, objectFit: 'cover', display: 'block' }}
          />
        </div>
      </div>
    );
  }

  const userTeam = getCareerTeam(career, career.teamId);
  const standings = computeCareerStandings(career);
  const userRank = standings.findIndex((r) => r.teamId === career.teamId) + 1;
  const userFixture = career.fixtures.find(
    (f) => f.matchday === career.currentMatchday && !f.played && (f.homeTeamId === career.teamId || f.awayTeamId === career.teamId),
  );
  const marketPlayers = career.leagueTeamIds
    .filter((id) => id !== career.teamId)
    .flatMap((id) => {
      const club = getCareerTeam(career, id);
      return club.players.map((p) => ({ clubId: id, clubName: club.name, player: p }));
    })
    .filter((item) => item.player.name.toLowerCase().includes(searchMarket.toLowerCase()))
    .sort((a, b) => b.player.ovr - a.player.ovr)
    .slice(0, 32);

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">{userTeam.name} · Season {career.season}</h1>
          <div className="section-subtitle">
            {career.managerName} · Matchday {career.currentMatchday} · Rank #{userRank} · Objective: {career.objective}
          </div>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
          {career.seasonComplete ? (
            <button id="btn-next-season" className="btn btn-gold btn-lg" onClick={() => onUpdateCareer(startNextCareerSeason(career))}>
              Start Season {career.season + 1}
            </button>
          ) : (
            <>
              <button className="btn" onClick={() => onUpdateCareer(simulateOtherMatchdayFixtures(career))}>
                Sim Others
              </button>
              <button id="btn-sim-matchday" className="btn btn-gold" onClick={() => onUpdateCareer(simulateCareerMatchday(career))}>
                <FastForward size={15} /> Sim Matchday
              </button>
            </>
          )}
          <button className="btn btn-danger" onClick={() => { if (window.confirm('Reset your career? All seasons, trophies and transfers will be lost.')) onUpdateCareer(null); }}>
            <Trash2 size={15} /> Reset
          </button>
        </div>
      </div>

      {/* KPI Strip */}
      <div className="stat-strip" style={{ marginBottom: 16 }}>
        <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--emerald)' }}>€{career.budget.toFixed(1)}M</div><div className="stat-lbl">Transfer Budget</div></div>
        <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--gold)' }}>{career.managerRating}</div><div className="stat-lbl">Board Rating</div></div>
        <div className="stat-cell"><div className="stat-val">{userTeam.ovr}</div><div className="stat-lbl">Squad OVR</div></div>
        <div className="stat-cell"><div className="stat-val">{career.trainingEnergy}/3</div><div className="stat-lbl">Training Energy</div></div>
      </div>

      <div className="tabs">
        <button className={`tab-btn ${tab === 'overview' ? 'active' : ''}`} onClick={() => setTab('overview')}>Hub</button>
        <button id="career-tab-lineup" className={`tab-btn ${tab === 'lineup' ? 'active' : ''}`} onClick={() => setTab('lineup')}>Lineup</button>
        <button className={`tab-btn ${tab === 'table' ? 'active' : ''}`} onClick={() => setTab('table')}>League Table</button>
        <button className={`tab-btn ${tab === 'transfers' ? 'active' : ''}`} onClick={() => setTab('transfers')}>
          <ArrowRightLeft size={13} /> Transfers
        </button>
        <button className={`tab-btn ${tab === 'training' ? 'active' : ''}`} onClick={() => setTab('training')}>
          <Dumbbell size={13} /> Training
        </button>
        <button className={`tab-btn ${tab === 'youth' ? 'active' : ''}`} onClick={() => setTab('youth')}>Youth Academy ({career.youthProspects.length})</button>
        <button className={`tab-btn ${tab === 'inbox' ? 'active' : ''}`} onClick={() => setTab('inbox')}>
          <Mail size={13} /> Inbox ({career.inbox.length})
        </button>
      </div>

      {tab === 'overview' && (
        <div className="grid-2">
          <div className="panel">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 12 }}>Next Fixture</h3>
            {userFixture ? (
              <div>
                <div className="display-font" style={{ fontSize: 32, fontWeight: 700, marginBottom: 8 }}>
                  {getCareerTeam(career, userFixture.homeTeamId).name} vs {getCareerTeam(career, userFixture.awayTeamId).name}
                </div>
                <div style={{ color: 'var(--text-secondary)', fontSize: 13, marginBottom: 16 }}>
                  Matchday {userFixture.matchday} · {userFixture.homeTeamId === career.teamId ? 'Home' : 'Away'}
                </div>
                <button id="btn-play-career-fixture" className="btn btn-primary btn-lg" onClick={() => onPlayFixture(userFixture)}>
                  <Play size={18} /> Play Fixture
                </button>
              </div>
            ) : (
              <div style={{ color: 'var(--text-secondary)' }}>
                {career.seasonComplete ? 'Season finished! Advance to next season above.' : 'Fixture completed — simulate remaining matchday games.'}
              </div>
            )}
          </div>
          <div className="panel">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 12 }}>Club Honours & Top Scorers</h3>
            {career.trophies.length > 0 && (
              <div style={{ marginBottom: 12, color: 'var(--emerald)', fontSize: 13, fontWeight: 600 }}>
                {career.trophies.join(' · ')}
              </div>
            )}
            <table className="data-table">
              <thead><tr><th>Player</th><th>Club</th><th>Goals</th></tr></thead>
              <tbody>
                {Object.values(career.topScorers).sort((a, b) => b.goals - a.goals).slice(0, 6).map((sc) => (
                  <tr key={sc.playerId + sc.name}>
                    <td>{sc.name}</td>
                    <td>{getCareerTeam(career, sc.teamId).shortName}</td>
                    <td><strong style={{ color: 'var(--gold)' }}>{sc.goals}</strong></td>
                  </tr>
                ))}
                {Object.keys(career.topScorers).length === 0 && (
                  <tr><td colSpan={3} style={{ color: 'var(--text-secondary)' }}>No goals scored yet this season.</td></tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {tab === 'lineup' && (() => {
        const slots = FORMATIONS[userTeam.defaultTactics.formation]?.slots ?? FORMATIONS['4-3-3'].slots;
        const byId = new Map(userTeam.players.map((p) => [p.id, p]));
        const starters = userTeam.startingIds.map((id) => byId.get(id)).filter((p): p is NonNullable<typeof p> => !!p);
        const bench = userTeam.players.filter((p) => !userTeam.startingIds.includes(p.id));
        const apply = (res: ReturnType<typeof setCareerStarter>) => {
          if (res.ok) onUpdateCareer(res.career);
          else onNotify(res.error);
        };
        const setRole = (role: 'captainId' | 'penaltyTakerId' | 'freeKickTakerId' | 'cornerTakerId', id: string) =>
          apply(setCareerLineup(career, {
            startingIds: userTeam.startingIds,
            benchIds: userTeam.benchIds,
            captainId: userTeam.captainId,
            penaltyTakerId: userTeam.penaltyTakerId,
            freeKickTakerId: userTeam.freeKickTakerId,
            cornerTakerId: userTeam.cornerTakerId,
            [role]: id,
          }));
        return (
          <div className="panel" data-testid="career-lineup">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 6 }}>Starting XI</h3>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
              Pick anyone in your squad, signings and promoted youth included. Picking a player who already starts swaps the two.
            </div>
            <table className="data-table">
              <thead><tr><th>Slot</th><th>Player</th><th>Pos</th><th>OVR</th><th>Fitness</th></tr></thead>
              <tbody>
                {userTeam.startingIds.map((id, i) => {
                  const p = byId.get(id);
                  const slotLabel = slots[i]?.subPosition ?? `#${i + 1}`;
                  const options = i === 0 ? userTeam.players.filter((q) => q.position === 'GK') : userTeam.players;
                  return (
                    <tr key={`slot-${i}`}>
                      <td><label htmlFor={`lineup-slot-${i}`}>{slotLabel}</label></td>
                      <td>
                        <select id={`lineup-slot-${i}`} className="select" value={id} onChange={(e) => apply(setCareerStarter(career, i, e.target.value))}>
                          {options.map((q) => (
                            <option key={q.id} value={q.id}>
                              {q.name} ({q.subPosition} {q.ovr}){userTeam.startingIds.includes(q.id) && q.id !== id ? ' · starting' : ''}
                            </option>
                          ))}
                        </select>
                      </td>
                      <td>{p?.subPosition}</td>
                      <td>{p?.ovr}</td>
                      <td>{p?.fitness}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
            <div className="grid-2" style={{ marginTop: 14, gap: 12 }}>
              {([
                ['captainId', 'Captain'],
                ['penaltyTakerId', 'Penalty Taker'],
                ['freeKickTakerId', 'Free Kick Taker'],
                ['cornerTakerId', 'Corner Taker'],
              ] as const).map(([role, label]) => (
                <div className="field" key={role}>
                  <label htmlFor={`lineup-${role}`}>{label}</label>
                  <select id={`lineup-${role}`} className="select" value={userTeam[role]} onChange={(e) => setRole(role, e.target.value)}>
                    {starters.map((q) => <option key={q.id} value={q.id}>{q.name}</option>)}
                  </select>
                </div>
              ))}
            </div>
            <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 12 }}>
              Bench: {bench.map((p) => p.name).join(', ') || 'none'}
            </div>
          </div>
        );
      })()}

      {tab === 'table' && (
        <div className="panel">
          <table className="data-table">
            <thead><tr><th>#</th><th>Club</th><th>P</th><th>W</th><th>D</th><th>L</th><th>GF</th><th>GA</th><th>GD</th><th>Pts</th></tr></thead>
            <tbody>
              {standings.map((r, i) => (
                <tr key={r.teamId} className={r.teamId === career.teamId ? 'user-row' : ''}>
                  <td>{i + 1}</td>
                  <td><strong>{getCareerTeam(career, r.teamId).name}</strong></td>
                  <td>{r.played}</td>
                  <td>{r.won}</td>
                  <td>{r.drawn}</td>
                  <td>{r.lost}</td>
                  <td>{r.gf}</td>
                  <td>{r.ga}</td>
                  <td>{r.gd >= 0 ? `+${r.gd}` : r.gd}</td>
                  <td><strong style={{ color: 'var(--gold)' }}>{r.points}</strong></td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'transfers' && (
        <div className="grid-2">
          <div className="panel">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 10 }}>Transfer Market</h3>
            <input className="input" style={{ marginBottom: 10 }} placeholder="Search player..." value={searchMarket} onChange={(e) => setSearchMarket(e.target.value)} />
            <div style={{ maxHeight: 360, overflowY: 'auto' }}>
              <table className="data-table">
                <thead><tr><th>Player</th><th>Pos</th><th>OVR</th><th>Fee</th><th></th></tr></thead>
                <tbody>
                  {marketPlayers.map((item) => (
                    <tr key={item.player.id}>
                      <td><div>{item.player.name}</div><div style={{ fontSize: 11, color: 'var(--text-secondary)' }}>{item.clubName}</div></td>
                      <td>{item.player.subPosition}</td>
                      <td>{item.player.ovr}</td>
                      <td>€{item.player.value}M</td>
                      <td>
                        <button
                          className="btn btn-sm btn-primary"
                          onClick={() => {
                            const res = buyPlayerTransfer(career, item.clubId, item.player.id);
                            if (res.ok) {
                              onUpdateCareer(res.career);
                              onNotify(`Signed ${item.player.name}!`);
                            } else onNotify(res.error);
                          }}
                        >
                          Buy
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
          <div className="panel">
            <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 10 }}>Sell From Your Squad ({userTeam.players.length}/26)</h3>
            <div style={{ maxHeight: 400, overflowY: 'auto' }}>
              <table className="data-table">
                <thead><tr><th>Player</th><th>Pos</th><th>OVR</th><th>Value</th><th></th></tr></thead>
                <tbody>
                  {userTeam.players.map((p) => (
                    <tr key={p.id}>
                      <td>{p.name}</td>
                      <td>{p.subPosition}</td>
                      <td>{p.ovr}</td>
                      <td>€{Math.round(p.value * 0.95 * 10) / 10}M</td>
                      <td>
                        <button
                          className="btn btn-sm btn-danger"
                          onClick={() => {
                            const res = sellPlayerTransfer(career, p.id);
                            if (res.ok) {
                              onUpdateCareer(res.career);
                              onNotify(`Sold ${p.name}!`);
                            } else onNotify(res.error);
                          }}
                        >
                          Sell
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {tab === 'training' && (
        <div className="panel">
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 14, flexWrap: 'wrap', gap: 12 }}>
            <h3 style={{ fontSize: 22, color: 'var(--gold)' }}>Weekly Training ({career.trainingEnergy}/3 Energy)</h3>
            <select className="select" style={{ maxWidth: 220 }} value={trainFocus} onChange={(e) => setTrainFocus(e.target.value as typeof trainFocus)}>
              <option value="shooting">Finishing (+2 SHO)</option>
              <option value="pace">Sprint Speed (+2 PAC)</option>
              <option value="passing">Vision & Passing (+2 PAS)</option>
              <option value="dribbling">Close Control (+2 DRI)</option>
              <option value="defending">Tackling (+2 DEF)</option>
              <option value="fitness">Recovery (+15 Fitness)</option>
            </select>
          </div>
          <table className="data-table">
            <thead><tr><th>Player</th><th>Pos</th><th>OVR / POT</th><th>Fitness</th><th>Morale</th><th></th></tr></thead>
            <tbody>
              {userTeam.players.map((p) => (
                <tr key={p.id}>
                  <td>{p.name}</td>
                  <td>{p.subPosition}</td>
                  <td>{p.ovr} / <span style={{ color: 'var(--emerald)' }}>{p.potential}</span></td>
                  <td>{p.fitness}%</td>
                  <td>{p.morale}%</td>
                  <td>
                    <button
                      className="btn btn-sm btn-gold"
                      disabled={career.trainingEnergy <= 0}
                      onClick={() => {
                        const res = runTrainingDrill(career, p.id, trainFocus);
                        if (res.ok) {
                          onUpdateCareer(res.career);
                          onNotify(`${p.name} trained ${trainFocus}!`);
                        } else onNotify(res.error);
                      }}
                    >
                      Train
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {tab === 'youth' && (
        <div className="panel">
          <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 12 }}>Youth Academy Prospects</h3>
          {career.youthProspects.length === 0 ? (
            <div style={{ color: 'var(--text-secondary)' }}>All prospects promoted this season. New class arrives next season!</div>
          ) : (
            <table className="data-table">
              <thead><tr><th>Prospect</th><th>Age</th><th>Pos</th><th>OVR</th><th>Potential</th><th></th></tr></thead>
              <tbody>
                {career.youthProspects.map((y) => (
                  <tr key={y.id}>
                    <td>{y.name}</td>
                    <td>{y.age}</td>
                    <td>{y.subPosition}</td>
                    <td>{y.ovr}</td>
                    <td><strong style={{ color: 'var(--emerald)' }}>{y.potential}</strong></td>
                    <td>
                      <button
                        className="btn btn-sm btn-primary"
                        onClick={() => {
                          const res = promoteYouthProspect(career, y.id);
                          if (res.ok) {
                            onUpdateCareer(res.career);
                            onNotify(`Promoted ${y.name} to senior squad!`);
                          } else onNotify(res.error);
                        }}
                      >
                        Promote
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}

      {tab === 'inbox' && (
        <div className="panel" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {career.inbox.map((msg) => (
            <div key={msg.id} style={{ padding: 14, background: 'rgba(255,255,255,0.03)', borderRadius: 8, borderLeft: '3px solid var(--gold)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 11.5, color: 'var(--text-secondary)' }}>
                <strong>{msg.from}</strong>
                <span>{msg.date}</span>
              </div>
              <div style={{ fontSize: 15, fontWeight: 600, margin: '4px 0' }}>{msg.subject}</div>
              <div style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{msg.body}</div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
};
