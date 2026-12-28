import { GameSettings, SaveData } from '../game/types';

declare global {
  interface Window {
    fifaDesktop?: {
      isDesktop: boolean;
      loadSave: () => Promise<unknown>;
      writeSave: (data: SaveData) => Promise<{ ok: boolean; error?: string }>;
      clearSave: () => Promise<{ ok: boolean; error?: string }>;
      getSavePath: () => Promise<string>;
      getAppInfo: () => Promise<{ name: string; version: string; platform: string; electron: string; isDesktop: boolean }>;
      toggleFullscreen: () => Promise<boolean>;
      quit: () => Promise<void>;
      onMenuAction: (cb: (action: string) => void) => () => void;
    };
  }
}

const STORAGE_KEY = 'fifa2026_desktop_save_v1';

export const DEFAULT_SETTINGS: GameSettings = {
  masterVolume: 80,
  crowdVolume: 65,
  sfxVolume: 85,
  muted: false,
  defaultDifficulty: 'professional',
  defaultHalfLength: 2,
  defaultCamera: 'tele',
  controlScheme: 'wasd',
  assistLevel: 'assisted',
  graphicsQuality: 'high',
  showRadar: true,
  showControlsHint: true,
  showCommentary: true,
  colorblindSafeKits: false,
};

export function createDefaultSave(): SaveData {
  return {
    version: 1,
    updatedAt: new Date().toISOString(),
    settings: { ...DEFAULT_SETTINGS },
    tournament: null,
    career: null,
    customTactics: {},
    customSquads: {},
    skillHighScores: { shooting: 0, freekick: 0, rondo: 0 },
    recentMatches: [],
  };
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);

// A tournament/career is only kept when it has every field the UI dereferences; a truncated,
// hand-edited or imported save with a partial object is dropped instead of crashing the app.
function isValidTournament(t: unknown): t is SaveData['tournament'] {
  return isObj(t)
    && Array.isArray(t.matches)
    && Array.isArray(t.teamIds)
    && isObj(t.groups)
    && typeof t.userTeamId === 'string'
    && typeof t.currentStage === 'string'
    && isObj(t.topScorers)
    && isObj(t.cleanSheets);
}

function isValidCareer(c: unknown): c is SaveData['career'] {
  return isObj(c)
    && Array.isArray(c.fixtures)
    && Array.isArray(c.leagueTeamIds)
    && typeof c.teamId === 'string'
    && typeof c.season === 'number'
    && typeof c.currentMatchday === 'number'
    && Array.isArray(c.youthProspects)
    && Array.isArray(c.inbox)
    && Array.isArray(c.transferHistory)
    && Array.isArray(c.trophies)
    && isObj(c.customTeams)
    && isObj(c.topScorers);
}

export function sanitizeSaveData(raw: unknown): SaveData {
  const base = createDefaultSave();
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return base;
  }
  const obj = raw as Partial<SaveData>;

  const settings = obj.settings && typeof obj.settings === 'object' ? obj.settings : ({} as Partial<GameSettings>);
  const clampedVol = (v: unknown, def: number) =>
    typeof v === 'number' && Number.isFinite(v) ? Math.max(0, Math.min(100, Math.round(v))) : def;

  const mergedSettings: GameSettings = {
    masterVolume: clampedVol(settings.masterVolume, DEFAULT_SETTINGS.masterVolume),
    crowdVolume: clampedVol(settings.crowdVolume, DEFAULT_SETTINGS.crowdVolume),
    sfxVolume: clampedVol(settings.sfxVolume, DEFAULT_SETTINGS.sfxVolume),
    muted: typeof settings.muted === 'boolean' ? settings.muted : DEFAULT_SETTINGS.muted,
    defaultDifficulty: ['amateur', 'semi-pro', 'professional', 'world-class', 'legendary'].includes(settings.defaultDifficulty as string)
      ? (settings.defaultDifficulty as GameSettings['defaultDifficulty'])
      : DEFAULT_SETTINGS.defaultDifficulty,
    defaultHalfLength: [1, 2, 3, 4, 6].includes(settings.defaultHalfLength as number)
      ? (settings.defaultHalfLength as number)
      : DEFAULT_SETTINGS.defaultHalfLength,
    defaultCamera: ['tele', 'dynamic', 'pro', 'tactical'].includes(settings.defaultCamera as string)
      ? (settings.defaultCamera as GameSettings['defaultCamera'])
      : DEFAULT_SETTINGS.defaultCamera,
    controlScheme: settings.controlScheme === 'arrows' ? 'arrows' : 'wasd',
    assistLevel: ['assisted', 'semi', 'manual'].includes(settings.assistLevel as string)
      ? (settings.assistLevel as GameSettings['assistLevel'])
      : DEFAULT_SETTINGS.assistLevel,
    graphicsQuality: ['low', 'medium', 'high'].includes(settings.graphicsQuality as string)
      ? (settings.graphicsQuality as GameSettings['graphicsQuality'])
      : DEFAULT_SETTINGS.graphicsQuality,
    showRadar: typeof settings.showRadar === 'boolean' ? settings.showRadar : true,
    showControlsHint: typeof settings.showControlsHint === 'boolean' ? settings.showControlsHint : true,
    showCommentary: typeof settings.showCommentary === 'boolean' ? settings.showCommentary : true,
    colorblindSafeKits: typeof settings.colorblindSafeKits === 'boolean' ? settings.colorblindSafeKits : false,
  };

  const scores = obj.skillHighScores && typeof obj.skillHighScores === 'object' ? obj.skillHighScores : base.skillHighScores;
  const safeNum = (v: unknown) => (typeof v === 'number' && Number.isFinite(v) && v >= 0 ? Math.round(v) : 0);

  return {
    version: 1,
    updatedAt: typeof obj.updatedAt === 'string' ? obj.updatedAt : base.updatedAt,
    settings: mergedSettings,
    tournament: isValidTournament(obj.tournament) ? obj.tournament : null,
    career: isValidCareer(obj.career) ? obj.career : null,
    customTactics: isObj(obj.customTactics) ? (obj.customTactics as SaveData['customTactics']) : {},
    customSquads: isObj(obj.customSquads) ? (obj.customSquads as SaveData['customSquads']) : {},
    skillHighScores: {
      shooting: safeNum(scores.shooting),
      freekick: safeNum(scores.freekick),
      rondo: safeNum(scores.rondo),
    },
    recentMatches: Array.isArray(obj.recentMatches) ? obj.recentMatches.slice(0, 25) : [],
  };
}

export async function loadSaveData(): Promise<SaveData> {
  if (typeof window !== 'undefined' && window.fifaDesktop?.isDesktop) {
    try {
      const data = await window.fifaDesktop.loadSave();
      if (data) return sanitizeSaveData(data);
    } catch {
      // fall through to default
    }
    return createDefaultSave();
  }
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return createDefaultSave();
    const parsed = JSON.parse(raw);
    return sanitizeSaveData(parsed);
  } catch {
    return createDefaultSave();
  }
}

export async function persistSaveData(data: SaveData): Promise<{ ok: boolean; error?: string }> {
  const stamped: SaveData = { ...data, updatedAt: new Date().toISOString() };
  if (typeof window !== 'undefined' && window.fifaDesktop?.isDesktop) {
    try {
      return await window.fifaDesktop.writeSave(stamped);
    } catch (err) {
      return { ok: false, error: String(err) };
    }
  }
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(stamped));
    return { ok: true };
  } catch (err) {
    return { ok: false, error: String(err) };
  }
}

export async function clearSaveData(): Promise<void> {
  if (typeof window !== 'undefined' && window.fifaDesktop?.isDesktop) {
    try {
      await window.fifaDesktop.clearSave();
    } catch {
      // ignore: same contract as the browser path (never rejects)
    }
    return;
  }
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export function exportSaveJson(data: SaveData): string {
  return JSON.stringify(data, null, 2);
}

export function importSaveJson(rawJson: string): { ok: true; data: SaveData } | { ok: false; error: string } {
  try {
    const parsed = JSON.parse(rawJson);
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return { ok: false, error: 'JSON root must be a save object.' };
    }
    return { ok: true, data: sanitizeSaveData(parsed) };
  } catch (err) {
    return { ok: false, error: `Invalid JSON: ${err instanceof Error ? err.message : String(err)}` };
  }
}
