import React, { useEffect, useState } from 'react';
import { Volume2, VolumeX, Download, Upload, Trash2 } from 'lucide-react';
import { GameSettings, SaveData } from '../game/types';
import { exportSaveJson, importSaveJson } from '../modes/storage';
import { soundEngine } from '../audio/soundEngine';

interface SettingsScreenProps {
  save: SaveData;
  onUpdateSettings: (s: GameSettings) => void;
  onImportSave: (data: SaveData) => void;
  onResetAll: () => void;
  onNotify: (msg: string) => void;
}

export const SettingsScreen: React.FC<SettingsScreenProps> = ({
  save,
  onUpdateSettings,
  onImportSave,
  onResetAll,
  onNotify,
}) => {
  const s = save.settings;
  const [importText, setImportText] = useState('');
  const [savePath, setSavePath] = useState<string>('Browser localStorage');
  const [gamepadName, setGamepadName] = useState<string>('No gamepad detected');

  useEffect(() => {
    if (window.fifaDesktop?.getSavePath) {
      window.fifaDesktop.getSavePath().then(setSavePath).catch(() => {});
    }
    const checkPads = () => {
      const gp = navigator.getGamepads?.()[0];
      setGamepadName(gp ? `${gp.id} (Connected)` : 'No gamepad detected (Keyboard ready)');
    };
    checkPads();
    window.addEventListener('gamepadconnected', checkPads);
    window.addEventListener('gamepaddisconnected', checkPads);
    return () => {
      window.removeEventListener('gamepadconnected', checkPads);
      window.removeEventListener('gamepaddisconnected', checkPads);
    };
  }, []);

  const update = (patch: Partial<GameSettings>) => {
    const next = { ...s, ...patch };
    soundEngine.applySettings(next);
    onUpdateSettings(next);
  };

  return (
    <div>
      <div className="section-header">
        <div>
          <h1 className="section-title">Settings, Audio & Saves</h1>
          <div className="section-subtitle">Configure desktop audio, gameplay defaults, accessibility, and save backup</div>
        </div>
        <button className="btn" onClick={() => update({ muted: !s.muted })}>
          {s.muted ? <><VolumeX size={16} /> Unmute Audio</> : <><Volume2 size={16} /> Mute Audio</>}
        </button>
      </div>

      <div className="grid-2">
        <div className="panel">
          <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 14 }}>Audio & Atmosphere</h3>
          <div className="field">
            <label htmlFor="set-master-volume">Master Volume ({s.masterVolume}%)</label>
            <input id="set-master-volume" type="range" min={0} max={100} value={s.masterVolume} onChange={(e) => update({ masterVolume: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label htmlFor="set-crowd-volume">Stadium Crowd Ambience ({s.crowdVolume}%)</label>
            <input id="set-crowd-volume" type="range" min={0} max={100} value={s.crowdVolume} onChange={(e) => update({ crowdVolume: Number(e.target.value) })} />
          </div>
          <div className="field">
            <label htmlFor="set-sfx-volume">SFX (Kicks, Whistles, Posts) ({s.sfxVolume}%)</label>
            <input id="set-sfx-volume" type="range" min={0} max={100} value={s.sfxVolume} onChange={(e) => update({ sfxVolume: Number(e.target.value) })} />
          </div>
          <button className="btn btn-sm" onClick={() => soundEngine.playTrophyFanfare()}>Test Audio Fanfare</button>

          <h3 style={{ fontSize: 22, color: 'var(--gold)', margin: '22px 0 12px' }}>Display & Accessibility</h3>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={s.showRadar} onChange={(e) => update({ showRadar: e.target.checked })} /> Show Pitch Radar Minimap
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={s.showControlsHint} onChange={(e) => update({ showControlsHint: e.target.checked })} /> Show Controls Hint Bar
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={s.showCommentary} onChange={(e) => update({ showCommentary: e.target.checked })} /> Show Live Text Commentary
          </label>
          <label style={{ display: 'flex', alignItems: 'center', gap: 10, fontSize: 13, cursor: 'pointer' }}>
            <input type="checkbox" checked={s.colorblindSafeKits} onChange={(e) => update({ colorblindSafeKits: e.target.checked })} /> Enhanced High-Contrast / Colorblind Kit Separation
          </label>
        </div>

        <div className="panel">
          <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 14 }}>Gameplay Defaults</h3>
          <div className="grid-2" style={{ gap: 12 }}>
            <div className="field">
              <label htmlFor="set-default-difficulty">Default Difficulty</label>
              <select id="set-default-difficulty" className="select" value={s.defaultDifficulty} onChange={(e) => update({ defaultDifficulty: e.target.value as GameSettings['defaultDifficulty'] })}>
                <option value="amateur">Amateur</option>
                <option value="semi-pro">Semi-Pro</option>
                <option value="professional">Professional</option>
                <option value="world-class">World Class</option>
                <option value="legendary">Legendary</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-default-half">Default Half Length</label>
              <select id="set-default-half" className="select" value={s.defaultHalfLength} onChange={(e) => update({ defaultHalfLength: Number(e.target.value) })}>
                <option value={1}>1 Min</option>
                <option value={2}>2 Min</option>
                <option value={3}>3 Min</option>
                <option value={4}>4 Min</option>
                <option value={6}>6 Min</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-default-camera">Default Camera</label>
              <select id="set-default-camera" className="select" value={s.defaultCamera} onChange={(e) => update({ defaultCamera: e.target.value as GameSettings['defaultCamera'] })}>
                <option value="tele">Tele Broadcast</option>
                <option value="dynamic">Dynamic</option>
                <option value="pro">Pro Chase</option>
                <option value="tactical">Tactical</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-graphics">Graphics Quality</label>
              <select id="set-graphics" className="select" value={s.graphicsQuality} onChange={(e) => update({ graphicsQuality: e.target.value as GameSettings['graphicsQuality'] })}>
                <option value="low">Low (Fastest)</option>
                <option value="medium">Medium</option>
                <option value="high">High (Shadows & AA)</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-control-scheme">Control Scheme</label>
              <select id="set-control-scheme" className="select" value={s.controlScheme} onChange={(e) => update({ controlScheme: e.target.value as GameSettings['controlScheme'] })}>
                <option value="wasd">WASD move · J/K/L/I actions</option>
                <option value="arrows">Arrow keys move · S/D/W/A actions</option>
              </select>
            </div>
            <div className="field">
              <label htmlFor="set-assist">Pass/Shot Assist</label>
              <select id="set-assist" className="select" value={s.assistLevel} onChange={(e) => update({ assistLevel: e.target.value as GameSettings['assistLevel'] })}>
                <option value="assisted">Assisted (auto-target)</option>
                <option value="semi">Semi-Assisted (aim decides)</option>
                <option value="manual">Manual (full aim, no help)</option>
              </select>
            </div>
          </div>
          <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 6 }}>
            Controller Status: <strong style={{ color: 'var(--emerald)' }}>{gamepadName}</strong>
          </div>
        </div>
      </div>

      <div className="panel" style={{ marginTop: 18 }}>
        <h3 style={{ fontSize: 22, color: 'var(--gold)', marginBottom: 8 }}>Save Data Management</h3>
        <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginBottom: 12 }}>
          Storage Location: <code style={{ color: 'var(--text-primary)' }}>{savePath}</code>
        </div>
        <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap', marginBottom: 12 }}>
          <button
            className="btn btn-gold"
            onClick={() => {
              const json = exportSaveJson(save);
              setImportText(json);
              onNotify('Exported save JSON into box below.');
            }}
          >
            <Download size={14} /> Export Save JSON
          </button>
          <button
            className="btn btn-primary"
            onClick={() => {
              const res = importSaveJson(importText);
              if (res.ok) {
                onImportSave(res.data);
                onNotify('Save imported successfully!');
              } else {
                onNotify(res.error);
              }
            }}
          >
            <Upload size={14} /> Import Save JSON
          </button>
          <button
            className="btn btn-danger"
            onClick={() => {
              if (!window.confirm('Reset ALL saved data (settings, tournament, career, squads, high scores)? This cannot be undone.')) return;
              onResetAll();
              onNotify('All saved data reset to defaults.');
            }}
          >
            <Trash2 size={14} /> Reset All Data
          </button>
        </div>
        <textarea
          className="textarea"
          rows={5}
          placeholder="Click Export Save JSON or paste a backup JSON here..."
          value={importText}
          onChange={(e) => setImportText(e.target.value)}
        />
      </div>
    </div>
  );
};
