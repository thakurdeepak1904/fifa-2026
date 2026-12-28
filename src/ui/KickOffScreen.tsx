import React, { useMemo, useState } from 'react';
import { Play, Shuffle } from 'lucide-react';
import { MatchSettings, TeamData } from '../game/types';
import { TEAMS, resolveMatchKits } from '../data/teams';
import { STADIUMS } from '../data/stadiums';

interface KickOffScreenProps {
  defaultSettings: MatchSettings;
  colorblindSafe: boolean;
  onStartMatch: (home: TeamData, away: TeamData, settings: MatchSettings) => void;
  onStartPenalties: (home: TeamData, away: TeamData, settings: MatchSettings) => void;
}

export const KickOffScreen: React.FC<KickOffScreenProps> = ({
  defaultSettings,
  colorblindSafe,
  onStartMatch,
  onStartPenalties,
}) => {
  const [homeId, setHomeId] = useState('arg');
  const [awayId, setAwayId] = useState('fra');
  const [filterHome, setFilterHome] = useState<'all' | 'national' | 'club'>('all');
  const [filterAway, setFilterAway] = useState<'all' | 'national' | 'club'>('all');
  const [searchHome, setSearchHome] = useState('');
  const [searchAway, setSearchAway] = useState('');
  const [settings, setSettings] = useState<MatchSettings>({ ...defaultSettings });

  const homeTeam = useMemo(() => TEAMS.find((t) => t.id === homeId) || TEAMS[0], [homeId]);
  const awayTeam = useMemo(() => TEAMS.find((t) => t.id === awayId) || TEAMS[1], [awayId]);
  const resolvedKits = useMemo(() => resolveMatchKits(homeTeam, awayTeam, colorblindSafe), [homeTeam, awayTeam, colorblindSafe]);

  const homeList = TEAMS.filter(
    (t) =>
      (filterHome === 'all' || t.category === filterHome) &&
      t.name.toLowerCase().includes(searchHome.toLowerCase()),
  );
  const awayList = TEAMS.filter(
    (t) =>
      (filterAway === 'all' || t.category === filterAway) &&
      t.name.toLowerCase().includes(searchAway.toLowerCase()),
  );

  const randomizeMatch = () => {
    const pool = [...TEAMS];
    const h = pool[Math.floor(Math.random() * pool.length)];
    let a = pool[Math.floor(Math.random() * pool.length)];
    if (a.id === h.id) a = pool[(pool.indexOf(h) + 1) % pool.length];
    setHomeId(h.id);
    setAwayId(a.id);
  };

  const renderTeamSelector = (
    label: string,
    team: TeamData,
    kitPrimary: string,
    kitNum: string,
    list: TeamData[],
    selectedId: string,
    onSelect: (id: string) => void,
    filter: 'all' | 'national' | 'club',
    setFilter: (f: 'all' | 'national' | 'club') => void,
    search: string,
    setSearch: (s: string) => void,
  ) => (
    <div className="panel">
      <div style={{ display: 'flex', alignItems: 'center', gap: 14, marginBottom: 14 }}>
        <div className="team-crest" style={{ background: kitPrimary, color: kitNum }}>
          {team.shortName}
        </div>
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 11, letterSpacing: '0.12em', color: 'var(--gold)', fontWeight: 700, textTransform: 'uppercase' }}>{label}</div>
          <h3 style={{ fontSize: 28, lineHeight: 1.05 }}>{team.name}</h3>
          <div style={{ fontSize: 12, color: 'var(--text-secondary)' }}>{team.region} · {team.defaultFormation}</div>
        </div>
      </div>

      <div className="stat-strip" style={{ marginBottom: 14 }}>
        <div className="stat-cell"><div className="stat-val" style={{ color: 'var(--gold)' }}>{team.ovr}</div><div className="stat-lbl">OVR</div></div>
        <div className="stat-cell"><div className="stat-val">{team.attack}</div><div className="stat-lbl">ATT</div></div>
        <div className="stat-cell"><div className="stat-val">{team.midfield}</div><div className="stat-lbl">MID</div></div>
        <div className="stat-cell"><div className="stat-val">{team.defense}</div><div className="stat-lbl">DEF</div></div>
      </div>

      <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
        {(['all', 'national', 'club'] as const).map((f) => (
          <button key={f} className={`btn btn-sm ${filter === f ? 'btn-gold' : ''}`} onClick={() => setFilter(f)}>
            {f === 'all' ? 'All' : f === 'national' ? 'Nations' : 'Clubs'}
          </button>
        ))}
      </div>
      <input
        className="input"
        style={{ marginBottom: 8 }}
        placeholder={`Search ${label.toLowerCase()} team...`}
        value={search}
        onChange={(e) => setSearch(e.target.value)}
      />
      <div className="team-list">
        {list.map((t) => (
          <button
            key={t.id}
            className={`team-row ${selectedId === t.id ? 'selected' : ''}`}
            onClick={() => onSelect(t.id)}
          >
            <span style={{ width: 10, height: 22, borderRadius: 2, background: t.homeKit.primary, flexShrink: 0 }} />
            <span style={{ flex: 1, fontWeight: 500 }}>{t.name}</span>
            <span className="display-font" style={{ fontSize: 18, color: 'var(--gold)' }}>{t.ovr}</span>
          </button>
        ))}
      </div>
    </div>
  );

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Kick Off</h1>
          <div className="section-subtitle">Select clubs or 2026 national squads, stadium conditions, and match rules</div>
        </div>
        <div style={{ display: 'flex', gap: 10 }}>
          <button id="btn-random-teams" className="btn" onClick={randomizeMatch}><Shuffle size={15} /> Randomize</button>
          <button id="btn-quick-penalties" className="btn btn-gold" onClick={() => onStartPenalties(homeTeam, awayTeam, settings)}>
            Penalty Shootout
          </button>
          <button id="btn-launch-kickoff" className="btn btn-primary btn-lg" onClick={() => onStartMatch(homeTeam, awayTeam, settings)}>
            <Play size={18} /> Kick Off
          </button>
        </div>
      </div>

      <div className="grid-match-setup">
        {renderTeamSelector(
          'Home',
          homeTeam,
          resolvedKits.homeKit.primary,
          resolvedKits.homeKit.numberColor,
          homeList,
          homeId,
          setHomeId,
          filterHome,
          setFilterHome,
          searchHome,
          setSearchHome,
        )}

        <div className="panel">
          <h3 style={{ fontSize: 22, marginBottom: 14, color: 'var(--gold)' }}>Match Settings</h3>
          <div className="field">
            <label htmlFor="ko-difficulty">Difficulty</label>
            <select id="ko-difficulty" className="select" value={settings.difficulty} onChange={(e) => setSettings({ ...settings, difficulty: e.target.value as MatchSettings['difficulty'] })}>
              <option value="amateur">Amateur</option>
              <option value="semi-pro">Semi-Pro</option>
              <option value="professional">Professional</option>
              <option value="world-class">World Class</option>
              <option value="legendary">Legendary</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="ko-half-length">Half Length</label>
            <select id="ko-half-length" className="select" value={settings.halfLengthMinutes} onChange={(e) => setSettings({ ...settings, halfLengthMinutes: Number(e.target.value) })}>
              <option value={1}>1 Min / Half (Fast)</option>
              <option value={2}>2 Min / Half</option>
              <option value={3}>3 Min / Half</option>
              <option value={4}>4 Min / Half</option>
              <option value={6}>6 Min / Half</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="ko-stadium">Stadium (2026 Host Venues)</label>
            <select id="ko-stadium" className="select" value={settings.stadiumId} onChange={(e) => setSettings({ ...settings, stadiumId: e.target.value })}>
              {STADIUMS.map((st) => (
                <option key={st.id} value={st.id}>{st.name} — {st.city}</option>
              ))}
            </select>
          </div>
          <div className="grid-2" style={{ gap: 10 }}>
            <div className="field">
              <label htmlFor="ko-time">Time</label>
              <select id="ko-time" className="select" value={settings.timeOfDay} onChange={(e) => setSettings({ ...settings, timeOfDay: e.target.value as MatchSettings['timeOfDay'] })}>
                <option value="night">Night</option>
                <option value="dusk">Dusk</option>
                <option value="day">Day</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="ko-weather">Weather</label>
              <select id="ko-weather" className="select" value={settings.weather} onChange={(e) => setSettings({ ...settings, weather: e.target.value as MatchSettings['weather'] })}>
                <option value="clear">Clear</option>
                <option value="rain">Rain</option>
                <option value="snow">Snow</option>
              </select>
            </div>
          </div>
          <div className="field">
            <label htmlFor="ko-camera">Camera Angle</label>
            <select id="ko-camera" className="select" value={settings.camera} onChange={(e) => setSettings({ ...settings, camera: e.target.value as MatchSettings['camera'] })}>
              <option value="tele">Tele Broadcast</option>
              <option value="dynamic">Dynamic</option>
              <option value="pro">Pro Chase</option>
              <option value="tactical">Tactical Overhead</option>
            </select>
          </div>
          <div className="field">
            <label htmlFor="ko-control-side">Control Side</label>
            <select id="ko-control-side" className="select" value={settings.controlSide} onChange={(e) => setSettings({ ...settings, controlSide: e.target.value as MatchSettings['controlSide'] })}>
              <option value="home">Play as Home</option>
              <option value="away">Play as Away</option>
              <option value="spectate">AI vs AI (Broadcast)</option>
            </select>
          </div>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, marginBottom: 8, cursor: 'pointer' }}>
            <input type="checkbox" checked={settings.extraTime} onChange={(e) => setSettings({ ...settings, extraTime: e.target.checked })} />
            Extra Time on Draw
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12.5, cursor: 'pointer' }}>
            <input type="checkbox" checked={settings.penalties} onChange={(e) => setSettings({ ...settings, penalties: e.target.checked })} />
            Penalty Shootout Tiebreaker
          </label>
        </div>

        {renderTeamSelector(
          'Away',
          awayTeam,
          resolvedKits.awayKit.primary,
          resolvedKits.awayKit.numberColor,
          awayList,
          awayId,
          setAwayId,
          filterAway,
          setFilterAway,
          searchAway,
          setSearchAway,
        )}
      </div>
    </div>
  );
};
