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

// A tournament/career is only kept when every field the screens read has the right type; a truncated,
// hand-edited or imported save with a broken object is dropped (that mode resets) instead of crashing.
const isStr = (v: unknown): v is string => typeof v === 'string';
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isBool = (v: unknown): v is boolean => typeof v === 'boolean';
const optNum = (v: unknown) => v === undefined || isNum(v);
const optStr = (v: unknown) => v === undefined || isStr(v);
const strOrNull = (v: unknown) => v === null || isStr(v);
const isArrOf = (v: unknown, ok: (x: unknown) => boolean): boolean => Array.isArray(v) && v.every(ok);
const isRecOf = (v: unknown, ok: (x: unknown) => boolean): boolean => isObj(v) && Object.values(v).every(ok);
const isStrArr = (v: unknown) => isArrOf(v, isStr);

const TOURNAMENT_STAGES = ['group', 'r16', 'qf', 'sf', 'third', 'final'];

function isScorerTally(v: unknown): boolean {
  return isObj(v) && isStr(v.playerId) && isStr(v.name) && isStr(v.teamId) && isNum(v.goals);
}

function isMatchScorer(v: unknown): boolean {
  return isObj(v) && (v.team === 'home' || v.team === 'away') && isStr(v.playerId) && isStr(v.playerName)
    && isNum(v.minute) && (v.ownGoal === undefined || isBool(v.ownGoal));
}

function isTournamentMatch(v: unknown): boolean {
  return isObj(v) && isStr(v.id) && TOURNAMENT_STAGES.includes(v.stage as string) && optStr(v.groupName)
    && isNum(v.matchday) && isStr(v.homeTeamId) && isStr(v.awayTeamId) && optNum(v.homeScore) && optNum(v.awayScore)
    && optNum(v.homePen) && optNum(v.awayPen) && isBool(v.played) && optStr(v.winnerId)
    && (v.scorers === undefined || isArrOf(v.scorers, isMatchScorer));
}

function isValidTournament(t: unknown): t is SaveData['tournament'] {
  return isObj(t)
    && isStr(t.id) && isStr(t.name) && (t.format === 16 || t.format === 32)
    && isStr(t.userTeamId) && isStrArr(t.teamIds)
    && isRecOf(t.groups, isStrArr)
    && isArrOf(t.matches, isTournamentMatch)
    && [...TOURNAMENT_STAGES, 'complete'].includes(t.currentStage as string)
    && strOrNull(t.championId) && strOrNull(t.runnerUpId) && strOrNull(t.thirdPlaceId)
    && isRecOf(t.topScorers, isScorerTally)
    && isRecOf(t.cleanSheets, (c) => isObj(c) && isStr(c.teamId) && isNum(c.count));
}

function isPlayer(v: unknown): boolean {
  return isObj(v) && isStr(v.id) && isStr(v.name) && isNum(v.shirtNumber) && isStr(v.position) && isStr(v.subPosition)
    && isNum(v.age) && isStr(v.nationality) && isNum(v.ovr) && isNum(v.potential) && isNum(v.value) && isNum(v.wage)
    && isNum(v.weakFoot) && isNum(v.skillMoves) && isNum(v.fitness) && isNum(v.morale)
    && isRecOf(v.attributes, isNum);
}

function isKit(v: unknown): boolean {
  return isRecOf(v, isStr);
}

function isTactics(v: unknown): boolean {
  return isObj(v) && isStr(v.formation) && isStr(v.defensiveStyle) && isStr(v.attackingStyle)
    && isNum(v.pressing) && isNum(v.lineHeight) && isNum(v.width);
}

function isTeam(v: unknown): boolean {
  return isObj(v) && isStr(v.id) && isStr(v.name) && isStr(v.shortName) && isStr(v.category) && isStr(v.region)
    && isNum(v.ovr) && isNum(v.attack) && isNum(v.midfield) && isNum(v.defense) && isNum(v.budget)
    && isKit(v.homeKit) && isKit(v.awayKit) && isStr(v.defaultFormation) && isTactics(v.defaultTactics)
    && isArrOf(v.players, isPlayer) && isStrArr(v.startingIds) && isStrArr(v.benchIds)
    && isStr(v.captainId) && isStr(v.penaltyTakerId) && isStr(v.freeKickTakerId) && isStr(v.cornerTakerId);
}

function isValidCareer(c: unknown): c is SaveData['career'] {
  return isObj(c)
    && isStr(c.id) && isStr(c.managerName) && isStr(c.teamId) && isStr(c.objective)
    && isNum(c.season) && isNum(c.currentMatchday) && isNum(c.budget) && isNum(c.managerRating) && isNum(c.trainingEnergy)
    && isStrArr(c.leagueTeamIds)
    && isArrOf(c.fixtures, (f) => isObj(f) && isStr(f.id) && isNum(f.matchday) && isStr(f.homeTeamId) && isStr(f.awayTeamId)
      && optNum(f.homeScore) && optNum(f.awayScore) && isBool(f.played))
    && isArrOf(c.youthProspects, isPlayer)
    && isArrOf(c.inbox, (m) => isObj(m) && isStr(m.id) && isStr(m.date) && isStr(m.from) && isStr(m.subject) && isStr(m.body)
      && isBool(m.read) && isStr(m.type))
    && isArrOf(c.transferHistory, (h) => isObj(h) && isStr(h.type) && isStr(h.playerName) && isNum(h.fee)
      && isStr(h.fromTeam) && isStr(h.toTeam) && isNum(h.season))
    && isRecOf(c.customTeams, isTeam)
    && isRecOf(c.topScorers, isScorerTally)
    && isStrArr(c.trophies)
    && isBool(c.seasonComplete);
}

/** Keep only well-formed entries of a record (custom squads / tactics). */
function filterRec<T>(v: unknown, ok: (x: unknown) => boolean): Record<string, T> {
  const out: Record<string, T> = {};
  if (!isObj(v)) return out;
  for (const [k, x] of Object.entries(v)) if (ok(x)) out[k] = x as T;
  return out;
}

function isCustomSquad(v: unknown): boolean {
  // Role fields may be missing (the team default is used then), but must be text when present.
  return isObj(v) && isStrArr(v.startingIds) && isStrArr(v.benchIds) && optStr(v.captainId) && optStr(v.penaltyTakerId)
    && optStr(v.freeKickTakerId) && optStr(v.cornerTakerId);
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
    customTactics: filterRec<SaveData['customTactics'][string]>(obj.customTactics, isTactics),
    customSquads: filterRec<SaveData['customSquads'][string]>(obj.customSquads, isCustomSquad),
    skillHighScores: {
      shooting: safeNum(scores.shooting),
      freekick: safeNum(scores.freekick),
      rondo: safeNum(scores.rondo),
    },
    recentMatches: Array.isArray(obj.recentMatches)
      ? obj.recentMatches.filter((m) => isObj(m) && isStr(m.date) && isStr(m.homeTeamId) && isStr(m.awayTeamId)
        && isNum(m.homeScore) && isNum(m.awayScore) && isStr(m.mode)).slice(0, 25)
      : [],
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
