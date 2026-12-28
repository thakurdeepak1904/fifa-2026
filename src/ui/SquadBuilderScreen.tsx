import React, { useMemo, useState } from 'react';
import { Save } from 'lucide-react';
import { SaveData, TeamTactics } from '../game/types';
import { TEAMS, getTeamById } from '../data/teams';
import { FORMATION_LIST, FORMATIONS, calculateTeamChemistry } from '../data/formations';

interface SquadBuilderScreenProps {
  save: SaveData;
  onSaveSquad: (
    teamId: string,
    tactics: TeamTactics,
    squad: SaveData['customSquads'][string],
  ) => void;
  onNotify: (msg: string) => void;
}

// A saved role (captain / set-piece taker) must belong to a starter; otherwise fall back to the default or the first starter.
const pickRole = (saved: string | undefined, fallback: string, starters: string[]) =>
  saved && starters.includes(saved) ? saved : starters.includes(fallback) ? fallback : starters[0] || fallback;

export const SquadBuilderScreen: React.FC<SquadBuilderScreenProps> = ({
  save,
  onSaveSquad,
  onNotify,
}) => {
  const [teamId, setTeamId] = useState('arg');
  const baseTeam = useMemo(() => getTeamById(teamId), [teamId]);

  const savedSquad = save.customSquads[teamId];
  const savedTactics = save.customTactics[teamId];

  const [startingIds, setStartingIds] = useState<string[]>(() => savedSquad?.startingIds || [...baseTeam.startingIds]);
  const [benchIds, setBenchIds] = useState<string[]>(() => savedSquad?.benchIds || [...baseTeam.benchIds]);
  const [captainId, setCaptainId] = useState<string>(() => pickRole(savedSquad?.captainId, baseTeam.captainId, savedSquad?.startingIds || baseTeam.startingIds));
  const [penaltyTakerId, setPenaltyTakerId] = useState<string>(() => pickRole(savedSquad?.penaltyTakerId, baseTeam.penaltyTakerId, savedSquad?.startingIds || baseTeam.startingIds));
  const [freeKickTakerId, setFreeKickTakerId] = useState<string>(() => pickRole(savedSquad?.freeKickTakerId, baseTeam.freeKickTakerId, savedSquad?.startingIds || baseTeam.startingIds));
  const [cornerTakerId, setCornerTakerId] = useState<string>(() => pickRole(savedSquad?.cornerTakerId, baseTeam.cornerTakerId, savedSquad?.startingIds || baseTeam.startingIds));
  const [tactics, setTactics] = useState<TeamTactics>(() => savedTactics ? { ...savedTactics } : { ...baseTeam.defaultTactics });
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const selectTeam = (id: string) => {
    setTeamId(id);
    const t = getTeamById(id);
    const sq = save.customSquads[id];
    const tac = save.customTactics[id];
    const starters = sq?.startingIds || [...t.startingIds];
    setStartingIds(starters);
    setBenchIds(sq?.benchIds || [...t.benchIds]);
    setCaptainId(pickRole(sq?.captainId, t.captainId, starters));
    setPenaltyTakerId(pickRole(sq?.penaltyTakerId, t.penaltyTakerId, starters));
    setFreeKickTakerId(pickRole(sq?.freeKickTakerId, t.freeKickTakerId, starters));
    setCornerTakerId(pickRole(sq?.cornerTakerId, t.cornerTakerId, starters));
    setTactics(tac ? { ...tac } : { ...t.defaultTactics });
    setSelectedId(null);
  };

  const getPlayer = (id: string) => baseTeam.players.find((p) => p.id === id) || baseTeam.players[0];

  const handleSwapClick = (clickedId: string) => {
    if (!selectedId) {
      setSelectedId(clickedId);
      return;
    }
    if (selectedId === clickedId) {
      setSelectedId(null);
      return;
    }
    const nextStart = [...startingIds];
    const nextBench = [...benchIds];
    const s1 = nextStart.indexOf(selectedId);
    const s2 = nextStart.indexOf(clickedId);
    const b1 = nextBench.indexOf(selectedId);
    const b2 = nextBench.indexOf(clickedId);

    if (s1 >= 0 && s2 >= 0) {
      [nextStart[s1], nextStart[s2]] = [nextStart[s2], nextStart[s1]];
    } else if (s1 >= 0 && b2 >= 0) {
      [nextStart[s1], nextBench[b2]] = [nextBench[b2], nextStart[s1]];
    } else if (b1 >= 0 && s2 >= 0) {
      [nextBench[b1], nextStart[s2]] = [nextStart[s2], nextBench[b1]];
    } else if (b1 >= 0 && b2 >= 0) {
      [nextBench[b1], nextBench[b2]] = [nextBench[b2], nextBench[b1]];
    }
    // A starter sent to the bench hands every role (captain / set pieces) to the player replacing them
    const outId = s1 >= 0 && b2 >= 0 ? selectedId : b1 >= 0 && s2 >= 0 ? clickedId : null;
    const inId = outId === selectedId ? clickedId : selectedId;
    if (outId) {
      const pass = (cur: string) => (cur === outId ? inId : cur);
      setCaptainId(pass);
      setPenaltyTakerId(pass);
      setFreeKickTakerId(pass);
      setCornerTakerId(pass);
    }
    setStartingIds(nextStart);
    setBenchIds(nextBench);
    setSelectedId(null);
  };

  const startingPlayers = startingIds.map(getPlayer);
  const chemInfo = calculateTeamChemistry(startingPlayers, tactics.formation);
  const slots = FORMATIONS[tactics.formation].slots;

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Squad Builder & Tactics</h1>
          <div className="section-subtitle">Click any two players to swap positions, customize formations, and assign set-piece takers</div>
        </div>
        <div style={{ display: 'flex', gap: 10, alignItems: 'center' }}>
          <select className="select" style={{ width: 220 }} value={teamId} onChange={(e) => selectTeam(e.target.value)}>
            {TEAMS.map((t) => (
              <option key={t.id} value={t.id}>{t.name} ({t.ovr})</option>
            ))}
          </select>
          <button
            id="btn-save-squad"
            className="btn btn-primary"
            onClick={() => {
              onSaveSquad(teamId, tactics, { startingIds, benchIds, captainId, penaltyTakerId, freeKickTakerId, cornerTakerId });
              onNotify(`Saved custom squad & tactics for ${baseTeam.name}!`);
            }}
          >
            <Save size={15} /> Save Squad
          </button>
        </div>
      </div>

      <div className="stat-strip" style={{ marginBottom: 16 }}>
        <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--gold)' }}>{chemInfo.effectiveOvr}</div><div className="stat-lbl">Effective OVR</div></div>
        <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--emerald)' }}>{chemInfo.chemistry}</div><div className="stat-lbl">Chemistry</div></div>
        <div className="stat-cell"><div className="stat-val">{tactics.formation}</div><div className="stat-lbl">Formation</div></div>
        <div className="stat-cell"><div className="stat-val">{tactics.pressing}</div><div className="stat-lbl">Pressing</div></div>
      </div>

      <div className="grid-2" style={{ gridTemplateColumns: 'minmax(0, 1.35fr) minmax(290px, 0.85fr)' }}>
        <div className="panel">
          <div className="tactical-pitch" data-testid="tactical-pitch">
            <div className="pitch-line-mid" />
            <div className="pitch-circle" />
            {slots.map((slot, i) => {
              const p = startingPlayers[i];
              if (!p) return null;
              const leftPct = 50 + slot.x * 43;
              const topPct = 50 + slot.z * 42;
              const isSelected = selectedId === p.id;
              return (
                <button
                  key={slot.slotIndex}
                  type="button"
                  className={`pitch-node ${isSelected ? 'selected' : ''}`}
                  style={{ left: `${leftPct}%`, top: `${topPct}%` }}
                  onClick={() => handleSwapClick(p.id)}
                >
                  <div style={{ fontSize: 10, color: 'var(--gold)', fontWeight: 700 }}>{slot.subPosition} · {chemInfo.slotRatings[i]}</div>
                  <div style={{ fontSize: 11.5, fontWeight: 600, whiteSpace: 'nowrap' }}>{p.name}</div>
                </button>
              );
            })}
          </div>

          <h3 style={{ fontSize: 18, color: 'var(--gold)', margin: '14px 0 8px' }}>Substitutes Bench (Click to Swap)</h3>
          <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8 }}>
            {benchIds.map((id) => {
              const p = getPlayer(id);
              const isSelected = selectedId === id;
              return (
                <button
                  key={id}
                  className={`btn btn-sm ${isSelected ? 'btn-gold' : ''}`}
                  onClick={() => handleSwapClick(id)}
                >
                  {p.subPosition} · {p.name} ({p.ovr})
                </button>
              );
            })}
          </div>
        </div>

        <div className="panel">
          <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 12 }}>Custom Tactics</h3>
          <div className="field">
            <label>Formation</label>
            <select className="select" value={tactics.formation} onChange={(e) => setTactics({ ...tactics, formation: e.target.value as TeamTactics['formation'] })}>
              {FORMATION_LIST.map((f) => (
                <option key={f} value={f}>{FORMATIONS[f].label}</option>
              ))}
            </select>
            <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{FORMATIONS[tactics.formation].description}</div>
          </div>
          <div className="field">
            <label>Defensive Style</label>
            <select className="select" value={tactics.defensiveStyle} onChange={(e) => setTactics({ ...tactics, defensiveStyle: e.target.value as TeamTactics['defensiveStyle'] })}>
              <option value="low-block">Low Block</option>
              <option value="balanced">Balanced</option>
              <option value="high-press">High Press</option>
            </select>
          </div>
          <div className="field">
            <label>Attacking Style</label>
            <select className="select" value={tactics.attackingStyle} onChange={(e) => setTactics({ ...tactics, attackingStyle: e.target.value as TeamTactics['attackingStyle'] })}>
              <option value="possession">Possession</option>
              <option value="balanced">Balanced</option>
              <option value="counter">Counter Attack</option>
              <option value="wing-play">Wing Play</option>
            </select>
          </div>
          <div className="field">
            <label>Pressing Intensity ({tactics.pressing})</label>
            <input type="range" min={20} max={95} value={tactics.pressing} onChange={(e) => setTactics({ ...tactics, pressing: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>Defensive Line Height ({tactics.lineHeight})</label>
            <input type="range" min={20} max={90} value={tactics.lineHeight} onChange={(e) => setTactics({ ...tactics, lineHeight: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label>Attacking Width ({tactics.width})</label>
            <input type="range" min={25} max={95} value={tactics.width} onChange={(e) => setTactics({ ...tactics, width: Number(e.target.value) })} />
          </div>

          <h3 style={{ fontSize: 18, color: 'var(--gold)', margin: '14px 0 10px' }}>Roles & Set-Piece Takers</h3>
          <div className="grid-2" style={{ gap: 8 }}>
            <div className="field"><label>Captain</label><select className="select" value={captainId} onChange={(e) => setCaptainId(e.target.value)}>{startingPlayers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Penalties</label><select className="select" value={penaltyTakerId} onChange={(e) => setPenaltyTakerId(e.target.value)}>{startingPlayers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Free Kicks</label><select className="select" value={freeKickTakerId} onChange={(e) => setFreeKickTakerId(e.target.value)}>{startingPlayers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
            <div className="field"><label>Corners</label><select className="select" value={cornerTakerId} onChange={(e) => setCornerTakerId(e.target.value)}>{startingPlayers.map((p) => <option key={p.id} value={p.id}>{p.name}</option>)}</select></div>
          </div>
        </div>
      </div>
    </div>
  );
};
