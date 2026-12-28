import {
  AssistLevel,
  AudioEvent,
  BallState,
  CommentaryLine,
  ControlInput,
  MatchEvent,
  MatchPhase,
  MatchResultSummary,
  MatchSettings,
  MatchState,
  PenaltyShootoutState,
  PlayerData,
  PlayerMatchStats,
  PlayerState,
  ReplayFrame,
  SetPieceType,
  TeamData,
  TeamMatchStats,
  TeamTactics,
  Vec3,
} from './types';
import { DIFFICULTY_CONFIG, MAX_SUBS, PHYSICS, PITCH, WEATHER_MODIFIERS } from './constants';
import { FORMATIONS, getPositionPenalty } from '../data/formations';
import { resolveMatchKits } from '../data/teams';
import { stepBallPhysics } from './physics';

let commentaryCounter = 1;
let eventCounter = 1;

export function createEmptyInput(): ControlInput {
  return {
    moveX: 0,
    moveZ: 0,
    sprint: false,
    pass: false,
    passJustPressed: false,
    shoot: false,
    shootJustReleased: false,
    shootHoldTime: 0,
    throughBall: false,
    throughJustPressed: false,
    lob: false,
    lobJustPressed: false,
    switchPlayerJustPressed: false,
    finesse: false,
    chip: false,
    skillMoveJustPressed: false,
  };
}

function emptyPlayerStats(): PlayerMatchStats {
  return {
    goals: 0,
    assists: 0,
    shots: 0,
    shotsOnTarget: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    tackles: 0,
    tacklesWon: 0,
    fouls: 0,
    yellowCards: 0,
    redCards: 0,
    saves: 0,
    distance: 0,
    rating: 6.5,
  };
}

function emptyTeamStats(): TeamMatchStats {
  return {
    possessionTime: 0,
    shots: 0,
    shotsOnTarget: 0,
    xg: 0,
    passesAttempted: 0,
    passesCompleted: 0,
    tackles: 0,
    fouls: 0,
    corners: 0,
    offsides: 0,
    yellowCards: 0,
    redCards: 0,
    saves: 0,
    postHits: 0,
  };
}

export function nextRand(state: MatchState): number {
  let s = state.rngState >>> 0;
  s = (s + 0x6d2b79f5) >>> 0;
  let t = Math.imul(s ^ (s >>> 15), 1 | s);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  state.rngState = s;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

function randRange(state: MatchState, min: number, max: number): number {
  return min + nextRand(state) * (max - min);
}

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

function normAngle(a: number): number {
  let r = a;
  while (r > Math.PI) r -= Math.PI * 2;
  while (r < -Math.PI) r += Math.PI * 2;
  return r;
}

function lerpAngle(a: number, b: number, t: number): number {
  return a + normAngle(b - a) * clamp(t, 0, 1);
}

function distXZ(a: Vec3, b: Vec3): number {
  return Math.hypot(a.x - b.x, a.z - b.z);
}

export function getAttackDir(state: MatchState, team: 'home' | 'away'): 1 | -1 {
  return team === 'home' ? state.homeAttackDir : (state.homeAttackDir === 1 ? -1 : 1);
}

function getOpponent(team: 'home' | 'away'): 'home' | 'away' {
  return team === 'home' ? 'away' : 'home';
}

/** Match-clock seconds per real second (the clock is compressed to halfLengthMinutes). */
function matchTimeScale(state: MatchState): number {
  return (45 * 60) / Math.max(20, state.settings.halfLengthMinutes * 60);
}

/** The team that conceded the most recent goal (goal events always carry the scoring team). */
function concedingTeamOfLastGoal(state: MatchState): 'home' | 'away' {
  for (let i = state.events.length - 1; i >= 0; i--) {
    const e = state.events[i];
    if (e.type === 'goal' || e.type === 'own-goal' || e.type === 'penalty-goal') return getOpponent(e.team);
  }
  return 'away';
}

/** Match-clock second at which the current period ends (including stoppage time). */
export function getPeriodEndSeconds(state: MatchState): number {
  return state.period === 1
    ? (45 + Math.ceil(state.stoppageMinutes)) * 60
    : state.period === 2
    ? (90 + Math.ceil(state.stoppageMinutes)) * 60
    : state.period === 3
    ? (105 + Math.ceil(state.stoppageMinutes * 0.5)) * 60
    : (120 + Math.ceil(state.stoppageMinutes * 0.5)) * 60;
}

function getTeamTactics(state: MatchState, team: 'home' | 'away'): TeamTactics {
  return team === 'home' ? state.homeTactics : state.awayTactics;
}

function getTeamData(state: MatchState, team: 'home' | 'away'): TeamData {
  return team === 'home' ? state.homeTeam : state.awayTeam;
}

function pushAudio(state: MatchState, type: AudioEvent['type'], intensity = 0.8): void {
  if (state.audioQueue.length < 16) {
    state.audioQueue.push({ type, intensity: clamp(intensity, 0, 1) });
  }
}

function pushCommentary(state: MatchState, text: string, tone: CommentaryLine['tone'] = 'normal'): void {
  state.commentary.unshift({
    id: commentaryCounter++,
    minute: Math.min(125, state.matchMinute),
    text,
    tone,
  });
  if (state.commentary.length > 10) state.commentary.length = 10;
}

function pushEvent(state: MatchState, ev: Omit<MatchEvent, 'id'>): void {
  state.events.push({ ...ev, id: `ev_${eventCounter++}` });
}

function showBanner(state: MatchState, text: string, subtext: string | null, duration = 2.0): void {
  state.bannerText = text;
  state.bannerSubtext = subtext;
  state.bannerTimer = duration;
}

function getEffectiveAttr(p: PlayerState, attr: keyof PlayerData['attributes']): number {
  const base = p.data.attributes[attr] ?? p.data.ovr;
  const penalty = getPositionPenalty(p.data.position, p.assignedPosition);
  const fatigue = 0.72 + 0.28 * (p.stamina / 100);
  return clamp((base + penalty * 0.5) * fatigue, 25, 99);
}

function getSlotWorldAnchor(state: MatchState, team: 'home' | 'away', slotIndex: number): Vec3 {
  const tactics = getTeamTactics(state, team);
  const slots = FORMATIONS[tactics.formation].slots;
  const slot = slots[clamp(slotIndex, 0, 10)];
  const dir = getAttackDir(state, team);
  const widthFactor = 0.78 + (tactics.width / 100) * 0.36;
  const x = slot.x * PITCH.HALF_LENGTH * 0.88 * dir;
  const z = clamp(slot.z * PITCH.HALF_WIDTH * 0.86 * widthFactor, -PITCH.HALF_WIDTH + 3, PITCH.HALF_WIDTH - 3);
  return { x, y: 0, z };
}

function getKickoffAnchor(state: MatchState, team: 'home' | 'away', slotIndex: number, isKickingTeam: boolean): Vec3 {
  const dir = getAttackDir(state, team);
  const base = getSlotWorldAnchor(state, team, slotIndex);
  // Keep everyone inside own half
  if (slotIndex === 0) {
    return { x: -dir * (PITCH.HALF_LENGTH - 2.5), y: 0, z: 0 };
  }
  let x = base.x;
  let z = base.z;
  if (dir === 1) {
    x = Math.min(x, -1.8);
  } else {
    x = Math.max(x, 1.8);
  }
  // Keep defending team outside center circle
  const d = Math.hypot(x, z);
  if (!isKickingTeam && d < PITCH.CENTER_CIRCLE_RADIUS + 1.0) {
    x = -dir * (PITCH.CENTER_CIRCLE_RADIUS + 1.5);
  }
  if (isKickingTeam && slotIndex === 9) {
    return { x: -dir * 0.8, y: 0, z: 0.1 };
  }
  if (isKickingTeam && slotIndex === 10) {
    return { x: -dir * 2.2, y: 0, z: 3.2 };
  }
  if (isKickingTeam && d < 2.2) {
    x = -dir * 3.0;
  }
  return { x, y: 0, z };
}

function buildPlayersForTeam(team: TeamData, side: 'home' | 'away', tactics: TeamTactics): PlayerState[] {
  const slots = FORMATIONS[tactics.formation].slots;
  const starters = team.startingIds
    .map((id) => team.players.find((p) => p.id === id))
    .filter((p): p is PlayerData => Boolean(p));

  // Ensure always 11 players even if custom squad was malformed
  const used = new Set(starters.map((p) => p.id));
  for (const p of team.players) {
    if (starters.length >= 11) break;
    if (!used.has(p.id)) {
      starters.push(p);
      used.add(p.id);
    }
  }

  return starters.slice(0, 11).map((data, idx) => {
    const slot = slots[idx];
    return {
      id: `${side}_${data.id}`,
      team: side,
      data,
      slotIndex: idx,
      assignedPosition: slot.position,
      pos: { x: 0, y: 0, z: 0 },
      vel: { x: 0, y: 0, z: 0 },
      facing: side === 'home' ? 0 : Math.PI,
      stamina: clamp(data.fitness || 100, 65, 100),
      isSprinting: false,
      isControlled: false,
      hasBall: false,
      yellowCards: 0,
      redCarded: false,
      subbedOut: false,
      action: 'idle',
      actionTimer: 0,
      stunTimer: 0,
      kickCooldown: 0,
      tackleCooldown: 0,
      aiDecisionTimer: 0.1 + idx * 0.02,
      animPhase: idx * 0.7,
      stats: emptyPlayerStats(),
    };
  });
}

function createEmptyBall(): BallState {
  return {
    pos: { x: 0, y: PITCH.BALL_RADIUS, z: 0 },
    vel: { x: 0, y: 0, z: 0 },
    spin: { x: 0, y: 0, z: 0 },
    ownerId: null,
    lastTouchTeam: null,
    lastTouchPlayerId: null,
    lastPasserTeam: null,
    lastPasserId: null,
    lastPassTime: -10,
    offsideSnapshot: {},
    inGoal: null,
    netRipple: 0,
    netRipplePoint: { x: 0, y: 0, z: 0 },
    outOfBoundsCooldown: 0,
    postHitCooldown: 0,
  };
}

export function createMatchState(
  homeTeam: TeamData,
  awayTeam: TeamData,
  settings: MatchSettings,
  seed = Date.now(),
  colorblindSafeKits = false,
): MatchState {
  const homeTactics: TeamTactics = { ...homeTeam.defaultTactics };
  const awayTactics: TeamTactics = { ...awayTeam.defaultTactics };
  const { homeKit, awayKit } = resolveMatchKits(homeTeam, awayTeam, colorblindSafeKits);

  const homePlayers = buildPlayersForTeam(homeTeam, 'home', homeTactics);
  const awayPlayers = buildPlayersForTeam(awayTeam, 'away', awayTactics);
  const homeStarterIds = new Set(homePlayers.map((p) => p.data.id));
  const awayStarterIds = new Set(awayPlayers.map((p) => p.data.id));

  const state: MatchState = {
    id: `m_${seed}`,
    phase: 'kickoff',
    settings: { ...settings },
    homeTeam,
    awayTeam,
    homeTactics,
    awayTactics,
    homeKit,
    awayKit,
    homeScore: 0,
    awayScore: 0,
    period: 1,
    clockSeconds: 0,
    matchMinute: 0,
    stoppageMinutes: 0,
    phaseTimer: 1.4,
    homeAttackDir: 1,
    ball: createEmptyBall(),
    players: [...homePlayers, ...awayPlayers],
    homeBench: homeTeam.players.filter((p) => !homeStarterIds.has(p.id)),
    awayBench: awayTeam.players.filter((p) => !awayStarterIds.has(p.id)),
    homeSubsUsed: 0,
    awaySubsUsed: 0,
    setPiece: null,
    penaltyShootout: null,
    stats: { home: emptyTeamStats(), away: emptyTeamStats() },
    events: [],
    commentary: [],
    audioQueue: [],
    controlledPlayerId: null,
    chargePower: 0,
    bannerText: 'KICK OFF',
    bannerSubtext: `${homeTeam.name} vs ${awayTeam.name}`,
    bannerTimer: 2.2,
    replayBuffer: [],
    replayPlaybackIndex: 0,
    replayReturnPhase: 'kickoff',
    replayFrameTimer: 0,
    rngState: seed >>> 0 || 1234567,
    tickCount: 0,
    lastGoalScorerId: null,
    motmPlayerId: null,
    winner: null,
  };

  setupKickoff(state, 'home');
  pushCommentary(state, `Welcome to live coverage: ${homeTeam.name} take on ${awayTeam.name}.`, 'info');
  return state;
}

export function createPenaltyShootoutState(homeTeam: TeamData, awayTeam: TeamData): PenaltyShootoutState {
  return {
    round: 1,
    turn: 'home',
    kicks: [],
    homeScore: 0,
    awayScore: 0,
    aimX: 0,
    aimY: 0.45,
    power: 0.72,
    keeperDive: 0,
    phase: 'aiming',
    phaseTimer: 0,
    lastResult: null,
    winner: null,
  };
}

function activePlayers(state: MatchState, team?: 'home' | 'away'): PlayerState[] {
  return state.players.filter((p) => !p.redCarded && !p.subbedOut && (!team || p.team === team));
}

function findPlayer(state: MatchState, id: string | null): PlayerState | undefined {
  if (!id) return undefined;
  return state.players.find((p) => p.id === id);
}

function getGK(state: MatchState, team: 'home' | 'away'): PlayerState | undefined {
  const list = activePlayers(state, team);
  return list.find((p) => p.assignedPosition === 'GK') || list[0];
}

function releaseBall(state: MatchState, p?: PlayerState): void {
  if (p) p.hasBall = false;
  if (state.ball.ownerId) {
    const prev = findPlayer(state, state.ball.ownerId);
    if (prev) prev.hasBall = false;
  }
  state.ball.ownerId = null;
}

function giveBall(state: MatchState, p: PlayerState): void {
  if (p.redCarded || p.subbedOut) return;
  if (state.ball.ownerId && state.ball.ownerId !== p.id) {
    const prev = findPlayer(state, state.ball.ownerId);
    if (prev) prev.hasBall = false;
  }
  // Possession won by the other team: forget the previous pass (no stale completion / assist)
  if (state.ball.lastPasserId) {
    const passer = findPlayer(state, state.ball.lastPasserId);
    if (!passer || passer.team !== p.team) {
      state.ball.lastPasserId = null;
      state.ball.lastPasserTeam = null;
    }
  }
  // Someone has the ball under control: the offside phase of the last kick is over
  state.ball.offsideSnapshot = {};
  state.ball.lastShotOnTarget = undefined;
  state.ball.ownerId = p.id;
  state.ball.inGoal = null;
  p.hasBall = true;
  state.ball.lastTouchTeam = p.team;
  state.ball.lastTouchPlayerId = p.id;
  // Auto-switch control to new ball carrier if on user's team
  if (state.settings.controlSide === p.team) {
    setControlledPlayer(state, p.id);
  }
}

function setControlledPlayer(state: MatchState, id: string | null): void {
  if (state.controlledPlayerId) {
    const old = findPlayer(state, state.controlledPlayerId);
    if (old) old.isControlled = false;
  }
  state.controlledPlayerId = id;
  if (id) {
    const next = findPlayer(state, id);
    if (next && !next.redCarded && !next.subbedOut) {
      next.isControlled = true;
    } else {
      state.controlledPlayerId = null;
    }
  }
}

function selectBestControlledPlayer(state: MatchState, excludeCurrent = false): void {
  const side = state.settings.controlSide;
  if (side === 'spectate') {
    setControlledPlayer(state, null);
    return;
  }
  if (state.ball.ownerId) {
    const owner = findPlayer(state, state.ball.ownerId);
    if (owner && owner.team === side) {
      setControlledPlayer(state, owner.id);
      return;
    }
  }
  const candidates = activePlayers(state, side).filter((p) => p.assignedPosition !== 'GK' && (!excludeCurrent || p.id !== state.controlledPlayerId));
  if (candidates.length === 0) return;

  const target = {
    x: state.ball.pos.x + state.ball.vel.x * 0.28,
    y: 0,
    z: state.ball.pos.z + state.ball.vel.z * 0.28,
  };
  let best = candidates[0];
  let bestDist = Infinity;
  for (const c of candidates) {
    const d = distXZ(c.pos, target);
    if (d < bestDist) {
      bestDist = d;
      best = c;
    }
  }
  setControlledPlayer(state, best.id);
}

export function setupKickoff(state: MatchState, kickingTeam: 'home' | 'away'): void {
  releaseBall(state);
  state.ball.pos = { x: 0, y: PITCH.BALL_RADIUS, z: 0 };
  state.ball.vel = { x: 0, y: 0, z: 0 };
  state.ball.spin = { x: 0, y: 0, z: 0 };
  state.ball.inGoal = null;
  state.ball.offsideSnapshot = {};
  state.ball.outOfBoundsCooldown = 0.25;
  state.ball.lastPasserTeam = null;
  state.ball.lastPasserId = null;
  state.ball.lastShotOnTarget = undefined;
  state.ball.saveRolled = false;
  state.chargePower = 0;

  for (const side of ['home', 'away'] as const) {
    const dir = getAttackDir(state, side);
    for (const p of activePlayers(state, side)) {
      const anchor = getKickoffAnchor(state, side, p.slotIndex, side === kickingTeam);
      p.pos = { ...anchor };
      p.vel = { x: 0, y: 0, z: 0 };
      p.facing = dir === 1 ? 0 : Math.PI;
      p.action = 'idle';
      p.actionTimer = 0;
      p.stunTimer = 0;
      p.kickCooldown = 0;
      p.hasBall = false;
    }
  }

  const taker = pickTaker(state, kickingTeam, 'kickoff');
  // make sure the taker stands at the ball even if the usual slot-9 player is missing
  taker.pos = { x: -getAttackDir(state, kickingTeam) * 0.8, y: 0, z: 0.1 };
  // footage from before the restart must not show up in the next goal's replay
  state.replayBuffer.length = 0;
  state.phase = 'kickoff';
  state.phaseTimer = 1.0;
  state.setPiece = {
    type: 'kickoff',
    team: kickingTeam,
    pos: { x: 0, y: 0, z: 0 },
    takerId: taker.id,
    timer: state.settings.controlSide === kickingTeam ? 3.5 : 1.0,
    aimAngle: getAttackDir(state, kickingTeam) === 1 ? Math.PI : 0,
    power: 0.45,
    executed: false,
  };
  if (state.settings.controlSide === kickingTeam) {
    setControlledPlayer(state, taker.id);
  } else {
    selectBestControlledPlayer(state);
  }
}

function pickTaker(state: MatchState, team: 'home' | 'away', type: SetPieceType, spot?: Vec3): PlayerState {
  const list = activePlayers(state, team);
  const td = getTeamData(state, team);
  if (type === 'goal-kick') return getGK(state, team) || list[0];
  if (type === 'kickoff') {
    const outfield = list.filter((p) => p.assignedPosition !== 'GK');
    if (outfield.length === 0) return list[0];
    // the player standing nearest the centre spot takes it
    return outfield.reduce((best, p) => (Math.hypot(p.pos.x, p.pos.z) < Math.hypot(best.pos.x, best.pos.z) ? p : best));
  }
  if (type === 'penalty') {
    const designated = list.find((p) => p.data.id === td.penaltyTakerId);
    return designated || list.filter((p) => p.assignedPosition !== 'GK').sort((a, b) => b.data.attributes.shooting - a.data.attributes.shooting)[0] || list[0];
  }
  if (type === 'free-kick') {
    const designated = list.find((p) => p.data.id === td.freeKickTakerId);
    return designated || list.filter((p) => p.assignedPosition !== 'GK').sort((a, b) => b.data.attributes.passing - a.data.attributes.passing)[0] || list[0];
  }
  if (type === 'corner') {
    const designated = list.find((p) => p.data.id === td.cornerTakerId);
    return designated || list.filter((p) => p.assignedPosition !== 'GK')[0] || list[0];
  }
  // throw-in: closest outfield player
  const outfield = list.filter((p) => p.assignedPosition !== 'GK');
  if (spot && outfield.length > 0) {
    return outfield.sort((a, b) => distXZ(a.pos, spot) - distXZ(b.pos, spot))[0];
  }
  return outfield[0] || list[0];
}

export function triggerSetPiece(state: MatchState, type: SetPieceType, team: 'home' | 'away', spot: Vec3): void {
  releaseBall(state);
  const safeSpot: Vec3 = {
    x: clamp(spot.x, -PITCH.HALF_LENGTH, PITCH.HALF_LENGTH),
    y: PITCH.BALL_RADIUS,
    z: clamp(spot.z, -PITCH.HALF_WIDTH, PITCH.HALF_WIDTH),
  };

  if (type === 'corner') {
    const attackDir = getAttackDir(state, team);
    safeSpot.x = attackDir * (PITCH.HALF_LENGTH - 0.5);
    safeSpot.z = (spot.z >= 0 ? 1 : -1) * (PITCH.HALF_WIDTH - 0.5);
    state.stats[team].corners += 1;
  } else if (type === 'goal-kick') {
    const defDir = -getAttackDir(state, team);
    safeSpot.x = defDir * (PITCH.HALF_LENGTH - PITCH.SIX_YARD_DEPTH);
    safeSpot.z = (spot.z >= 0 ? 1 : -1) * 4.5;
  } else if (type === 'throw-in') {
    safeSpot.z = Math.sign(spot.z || 1) * (PITCH.HALF_WIDTH - 0.15);
    safeSpot.x = clamp(spot.x, -PITCH.HALF_LENGTH + 2, PITCH.HALF_LENGTH - 2);
  } else if (type === 'penalty') {
    const attackDir = getAttackDir(state, team);
    safeSpot.x = attackDir * (PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST);
    safeSpot.z = 0;
  }

  state.ball.pos = { ...safeSpot };
  state.ball.vel = { x: 0, y: 0, z: 0 };
  state.ball.spin = { x: 0, y: 0, z: 0 };
  state.ball.offsideSnapshot = {};
  state.ball.outOfBoundsCooldown = 0.5;
  state.ball.lastPasserId = null;
  state.ball.lastPasserTeam = null;
  state.ball.lastShotOnTarget = undefined;
  state.ball.saveRolled = false;
  state.chargePower = 0;

  const taker = pickTaker(state, team, type, safeSpot);
  const dir = getAttackDir(state, team);

  // Position players appropriately for set piece
  if (type === 'penalty') {
    const opp = getOpponent(team);
    const oppGK = getGK(state, opp);
    const goalX = dir * PITCH.HALF_LENGTH;
    for (const p of activePlayers(state)) {
      p.vel = { x: 0, y: 0, z: 0 };
      if (p.id === taker.id) {
        p.pos = { x: safeSpot.x - dir * 1.4, y: 0, z: 0 };
        p.facing = dir === 1 ? 0 : Math.PI;
      } else if (oppGK && p.id === oppGK.id) {
        p.pos = { x: goalX - dir * 0.25, y: 0, z: 0 };
        p.facing = dir === 1 ? Math.PI : 0;
      } else if (p.assignedPosition === 'GK') {
        p.pos = { x: -dir * (PITCH.HALF_LENGTH - 3), y: 0, z: 0 };
      } else {
        // Place outside penalty box
        const idx = p.slotIndex;
        const spreadZ = ((idx % 10) - 4.5) * 2.6;
        p.pos = { x: safeSpot.x - dir * (9.5 + (p.team === opp ? 0.5 : 2.0)), y: 0, z: spreadZ };
        p.facing = dir === 1 ? 0 : Math.PI;
      }
    }
  } else {
    // Move taker to ball, push opponents back >= 9.15m on free kicks / corners / goal kicks
    const opp = getOpponent(team);
    taker.pos = {
      x: safeSpot.x - (type === 'throw-in' ? 0 : dir * 0.9),
      y: 0,
      z: type === 'throw-in' ? safeSpot.z + Math.sign(safeSpot.z) * 0.6 : safeSpot.z,
    };
    taker.vel = { x: 0, y: 0, z: 0 };
    taker.facing = Math.atan2(0 - safeSpot.z, dir * PITCH.HALF_LENGTH - safeSpot.x);

    const minDist = type === 'throw-in' ? 2.5 : PITCH.FREE_KICK_WALL_DIST;
    let wallCount = 0;
    for (const p of activePlayers(state, opp)) {
      if (p.assignedPosition === 'GK' && type !== 'free-kick') continue;
      const d = distXZ(p.pos, safeSpot);
      if (type === 'free-kick' && Math.hypot(safeSpot.x - dir * PITCH.HALF_LENGTH, safeSpot.z) < 34 && wallCount < 3 && p.assignedPosition !== 'GK') {
        // Form a 3-player defensive wall at 9.15m towards goal
        const toGoalAngle = Math.atan2(0 - safeSpot.z, dir * PITCH.HALF_LENGTH - safeSpot.x);
        const perpX = -Math.sin(toGoalAngle);
        const perpZ = Math.cos(toGoalAngle);
        const offset = (wallCount - 1) * 0.85;
        p.pos = {
          x: clamp(safeSpot.x + Math.cos(toGoalAngle) * PITCH.FREE_KICK_WALL_DIST + perpX * offset, -PITCH.HALF_LENGTH + 1, PITCH.HALF_LENGTH - 1),
          y: 0,
          z: clamp(safeSpot.z + Math.sin(toGoalAngle) * PITCH.FREE_KICK_WALL_DIST + perpZ * offset, -PITCH.HALF_WIDTH + 1, PITCH.HALF_WIDTH - 1),
        };
        p.vel = { x: 0, y: 0, z: 0 };
        p.facing = toGoalAngle + Math.PI;
        wallCount++;
      } else if (d < minDist) {
        const ang = d > 1e-3 ? Math.atan2(p.pos.z - safeSpot.z, p.pos.x - safeSpot.x) : 0;
        p.pos = {
          x: clamp(safeSpot.x + Math.cos(ang) * (minDist + 0.8), -PITCH.HALF_LENGTH + 1, PITCH.HALF_LENGTH - 1),
          y: 0,
          z: clamp(safeSpot.z + Math.sin(ang) * (minDist + 0.8), -PITCH.HALF_WIDTH + 1, PITCH.HALF_WIDTH - 1),
        };
        // near a corner the clamp can pull the player back toward the ball: move him toward the pitch centre instead
        if (distXZ(p.pos, safeSpot) < minDist) {
          const toC = Math.atan2(-safeSpot.z, -safeSpot.x);
          p.pos = { x: safeSpot.x + Math.cos(toC) * (minDist + 0.8), y: 0, z: safeSpot.z + Math.sin(toC) * (minDist + 0.8) };
        }
        p.vel = { x: 0, y: 0, z: 0 };
      }
      // Law 16: opponents stay outside the penalty area until a goal kick is in play
      if (type === 'goal-kick') {
        const defDir = -dir;
        const boxEdge = PITCH.HALF_LENGTH - PITCH.PENALTY_BOX_DEPTH;
        if (p.pos.x * defDir > boxEdge && Math.abs(p.pos.z) < PITCH.PENALTY_BOX_HALF_WIDTH) {
          p.pos = { x: defDir * (boxEdge - 1), y: 0, z: p.pos.z };
          p.vel = { x: 0, y: 0, z: 0 };
        }
      }
    }

    if (type === 'corner') {
      // Crowd the penalty box with attacking headers & defenders
      const atkTargets = activePlayers(state, team).filter((p) => p.id !== taker.id && p.assignedPosition !== 'GK').slice(0, 5);
      const defTargets = activePlayers(state, opp).filter((p) => p.assignedPosition !== 'GK').slice(0, 6);
      const gx = dir * PITCH.HALF_LENGTH;
      atkTargets.forEach((p, idx) => {
        p.pos = { x: gx - dir * (7 + (idx % 2) * 4.5), y: 0, z: (idx - 2) * 3.1 };
        p.vel = { x: 0, y: 0, z: 0 };
      });
      defTargets.forEach((p, idx) => {
        p.pos = { x: gx - dir * (5 + (idx % 2) * 4.0), y: 0, z: (idx - 2.5) * 2.8 };
        p.vel = { x: 0, y: 0, z: 0 };
      });
    }
  }

  state.phase = 'set-piece';
  const labelMap: Record<SetPieceType, string> = {
    kickoff: 'KICK OFF',
    'throw-in': 'THROW-IN',
    'goal-kick': 'GOAL KICK',
    corner: 'CORNER KICK',
    'free-kick': 'FREE KICK',
    penalty: 'PENALTY KICK',
  };
  showBanner(state, labelMap[type], getTeamData(state, team).name, 1.8);
  pushAudio(state, 'whistle-short', 0.8);

  state.setPiece = {
    type,
    team,
    pos: safeSpot,
    takerId: taker.id,
    timer: state.settings.controlSide === team ? 5.0 : 1.25,
    aimAngle: Math.atan2(0 - safeSpot.z, dir * PITCH.HALF_LENGTH - safeSpot.x),
    power: type === 'penalty' ? 0.72 : type === 'free-kick' ? 0.68 : 0.58,
    executed: false,
  };
  if (state.settings.controlSide === team) {
    setControlledPlayer(state, taker.id);
  }
}

function captureOffsideSnapshot(state: MatchState, passer: PlayerState, recordPasser = true): void {
  const dir = getAttackDir(state, passer.team);
  const opp = getOpponent(passer.team);
  const oppPlayers = activePlayers(state, opp);
  // Sort opponents by how close they are to their own goal (largest X*dir)
  const oppCoords = oppPlayers.map((p) => p.pos.x * dir).sort((a, b) => b - a);
  const secondLastOpp = oppCoords.length >= 2 ? oppCoords[1] : PITCH.HALF_LENGTH;
  const ballLine = state.ball.pos.x * dir;
  const offsideLine = Math.max(0, ballLine, secondLastOpp);

  const snap: Record<string, boolean> = {};
  for (const mate of activePlayers(state, passer.team)) {
    if (mate.id === passer.id) continue;
    const mateCoord = mate.pos.x * dir;
    if (mateCoord > offsideLine + 0.35 && mateCoord > 0.2) {
      snap[mate.id] = true;
    }
  }
  state.ball.offsideSnapshot = snap;
  if (!recordPasser) return;
  state.ball.lastPasserTeam = passer.team;
  state.ball.lastPasserId = passer.id;
  state.ball.lastPassTime = state.clockSeconds;
}

export function kickBall(
  state: MatchState,
  kicker: PlayerState,
  targetX: number,
  targetZ: number,
  speed: number,
  loftVy: number,
  spinY = 0,
  spinX = 0,
  kind: 'pass' | 'through' | 'lob' | 'shot' | 'clear' = 'pass',
): void {
  const dx = targetX - state.ball.pos.x;
  const dz = targetZ - state.ball.pos.z;
  const d = Math.hypot(dx, dz);
  const nx = d > 1e-4 ? dx / d : getAttackDir(state, kicker.team);
  const nz = d > 1e-4 ? dz / d : 0;

  releaseBall(state, kicker);
  const clampedSpeed = clamp(speed, 4, PHYSICS.MAX_BALL_SPEED);
  state.ball.vel.x = nx * clampedSpeed;
  state.ball.vel.z = nz * clampedSpeed;
  state.ball.vel.y = clamp(loftVy, 0, 18);
  // spinX is top/back-spin: put it on the horizontal axis perpendicular to the kick (+spinX dips)
  state.ball.spin.x = spinX * nz;
  state.ball.spin.y = spinY;
  state.ball.spin.z = -spinX * nx;
  state.ball.lastTouchTeam = kicker.team;
  state.ball.lastTouchPlayerId = kicker.id;
  state.ball.outOfBoundsCooldown = 0.08;
  state.ball.saveRolled = false;
  state.ball.lastShotOnTarget = kind === 'shot' ? false : undefined;

  kicker.facing = Math.atan2(nz, nx);
  kicker.action = 'kick';
  kicker.actionTimer = 0.28;
  kicker.kickCooldown = 0.32;

  if (kind === 'pass' || kind === 'through' || kind === 'lob') {
    captureOffsideSnapshot(state, kicker);
    kicker.stats.passesAttempted += 1;
    state.stats[kicker.team].passesAttempted += 1;
    pushAudio(state, 'pass', clamp(clampedSpeed / 26, 0.35, 0.85));
  } else if (kind === 'shot') {
    // team-mates beyond the line when the shot is struck are still offside if they play a rebound
    captureOffsideSnapshot(state, kicker, false);
    kicker.stats.shots += 1;
    state.stats[kicker.team].shots += 1;
    // xG calculation based on distance & angle to goal
    const gx = getAttackDir(state, kicker.team) * PITCH.HALF_LENGTH;
    const dist = Math.hypot(gx - kicker.pos.x, kicker.pos.z);
    const angle = Math.abs(Math.atan2(kicker.pos.z, Math.max(1, Math.abs(gx - kicker.pos.x))));
    const xg = clamp(0.62 * Math.exp(-dist / 13.5) * Math.max(0.25, Math.cos(angle)), 0.02, 0.78);
    state.stats[kicker.team].xg += xg;
    // Shots on target estimate
    const tToGoal = Math.abs((gx - state.ball.pos.x) / (Math.abs(state.ball.vel.x) > 0.5 ? state.ball.vel.x : 1));
    const projZ = state.ball.pos.z + state.ball.vel.z * tToGoal;
    const projY = state.ball.pos.y + state.ball.vel.y * tToGoal - 0.5 * PHYSICS.GRAVITY * tToGoal * tToGoal;
    if (Math.abs(projZ) <= PITCH.GOAL_HALF_WIDTH + 0.45 && projY >= -0.2 && projY <= PITCH.GOAL_HEIGHT + 0.45) {
      kicker.stats.shotsOnTarget += 1;
      state.stats[kicker.team].shotsOnTarget += 1;
      state.ball.lastShotOnTarget = true;
    }
    pushAudio(state, 'kick', clamp(clampedSpeed / 30, 0.55, 1.0));
  } else {
    captureOffsideSnapshot(state, kicker, false); // a clearance to a team-mate is still subject to offside
    pushAudio(state, 'kick', 0.75);
  }
}

function executeSetPiece(state: MatchState, input: ControlInput, isHumanTurn: boolean, dt: number): void {
  const sp = state.setPiece;
  if (!sp) return;
  let taker = findPlayer(state, sp.takerId);
  if (!taker || taker.subbedOut || taker.redCarded) {
    taker = pickTaker(state, sp.team, sp.type, sp.pos);
    sp.takerId = taker.id;
  }
  const dir = getAttackDir(state, sp.team);
  const frames = dt * 60; // the aim rates below were tuned per 60 Hz frame

  if (isHumanTurn) {
    if (Math.abs(input.moveZ) > 0.1 || Math.abs(input.moveX) > 0.1) {
      sp.aimAngle = lerpAngle(sp.aimAngle, Math.atan2(input.moveZ, input.moveX), 1 - Math.pow(0.88, frames));
    }
    if (sp.type === 'free-kick' || sp.type === 'penalty') {
      sp.aimAngle = clamp(sp.aimAngle + input.moveZ * 0.015 * dir * frames, -Math.PI, Math.PI);
    }
  }

  sp.timer -= dt;
  const trigger =
    sp.timer <= 0 ||
    (isHumanTurn && (input.passJustPressed || input.shootJustReleased || input.lobJustPressed || input.throughJustPressed));

  if (!trigger) return;

  sp.executed = true;
  const teammates = activePlayers(state, sp.team).filter((p) => p.id !== taker.id && p.assignedPosition !== 'GK');

  if (sp.type === 'kickoff') {
    const mate = teammates.sort((a, b) => distXZ(a.pos, taker.pos) - distXZ(b.pos, taker.pos))[0];
    const tx = mate ? mate.pos.x : -dir * 4;
    const tz = mate ? mate.pos.z : 3;
    kickBall(state, taker, tx, tz, 11.5, 0.2, 0, 0, 'pass');
    state.ball.offsideSnapshot = {}; // No offside from kickoff
    pushAudio(state, 'whistle-short', 0.9);
  } else if (sp.type === 'throw-in') {
    const aimX = Math.cos(sp.aimAngle);
    const aimZ = Math.sin(sp.aimAngle);
    const mate = teammates
      .sort((a, b) => {
        const dotA = ((a.pos.x - taker.pos.x) * aimX + (a.pos.z - taker.pos.z) * aimZ) / Math.max(1, distXZ(a.pos, taker.pos));
        const dotB = ((b.pos.x - taker.pos.x) * aimX + (b.pos.z - taker.pos.z) * aimZ) / Math.max(1, distXZ(b.pos, taker.pos));
        return distXZ(a.pos, taker.pos) * (1.2 - dotA * 0.5) - distXZ(b.pos, taker.pos) * (1.2 - dotB * 0.5);
      })[0];
    state.ball.pos.y = 1.9;
    kickBall(state, taker, mate ? mate.pos.x : taker.pos.x + dir * 10, mate ? mate.pos.z : taker.pos.z * 0.5, 13.5, 1.8, 0, 0, 'pass');
    state.ball.offsideSnapshot = {}; // No offside on throw-in
    taker.action = 'throw';
  } else if (sp.type === 'goal-kick') {
    const wideTarget = teammates.find((m) => Math.abs(m.pos.z) > 10) || teammates[0];
    let tx = wideTarget ? wideTarget.pos.x + dir * 8 : dir * 12;
    let tz = wideTarget ? wideTarget.pos.z : randRange(state, -14, 14);
    if (isHumanTurn) {
      // follow the user's aim
      const L = 38;
      tx = clamp(sp.pos.x + Math.cos(sp.aimAngle) * L, -PITCH.HALF_LENGTH + 2, PITCH.HALF_LENGTH - 2);
      tz = clamp(sp.pos.z + Math.sin(sp.aimAngle) * L, -PITCH.HALF_WIDTH + 2, PITCH.HALF_WIDTH - 2);
    }
    kickBall(state, taker, tx, tz, 23.5, 6.2, 0, 0, 'lob');
    state.ball.offsideSnapshot = {}; // No offside on goal kick
  } else if (sp.type === 'corner') {
    let gx = dir * PITCH.HALF_LENGTH - dir * 8.5;
    let gz = randRange(state, -4.5, 4.5);
    if (isHumanTurn) {
      // deliver to where the user aims, kept inside the attacking box
      const L = 26;
      const lo = Math.min(dir * (PITCH.HALF_LENGTH - 16), dir * (PITCH.HALF_LENGTH - 2));
      const hi = Math.max(dir * (PITCH.HALF_LENGTH - 16), dir * (PITCH.HALF_LENGTH - 2));
      gx = clamp(sp.pos.x + Math.cos(sp.aimAngle) * L, lo, hi);
      gz = clamp(sp.pos.z + Math.sin(sp.aimAngle) * L, -16, 16);
    }
    // same swing (in-swinger) at both ends: the curl sign flips with the attack direction
    const spin = (sp.pos.z >= 0 ? -1 : 1) * 5.2 * dir;
    kickBall(state, taker, gx, gz, 21.5, 7.2, spin, 0, 'lob');
    state.ball.offsideSnapshot = {}; // No offside on corner
    pushCommentary(state, `Whipped corner delivery from ${taker.data.name}!`, 'exciting');
  } else if (sp.type === 'free-kick') {
    const gx = dir * PITCH.HALF_LENGTH;
    const distToGoal = Math.hypot(gx - sp.pos.x, sp.pos.z);
    if (distToGoal < 32 && (isHumanTurn ? input.shootJustReleased || input.shoot : nextRand(state) < 0.72)) {
      const maxZ = PITCH.GOAL_HALF_WIDTH - 0.6;
      let targetZ: number;
      if (isHumanTurn) {
        // the stick at release wins; otherwise project the steered aim onto the goal line
        const ax = Math.cos(sp.aimAngle);
        const dxg = gx - sp.pos.x;
        targetZ = Math.abs(input.moveZ) > 0.15
          ? clamp(input.moveZ, -1, 1) * maxZ
          : ax * Math.sign(dxg) > 0.05
          ? clamp(sp.pos.z + (Math.sin(sp.aimAngle) / ax) * dxg, -maxZ, maxZ)
          : 0;
      } else {
        targetZ = randRange(state, -maxZ, maxZ);
      }
      const curve = (targetZ >= 0 ? 6.5 : -6.5) * dir;
      const fkSpeed = isHumanTurn && input.shootHoldTime > 0.1 ? 21 + clamp(input.shootHoldTime / 0.85, 0.3, 1) * 8 : 26.5;
      kickBall(state, taker, gx, targetZ, fkSpeed, 6.4, curve, -3.5, 'shot');
      pushCommentary(state, `${taker.data.name} bends the free kick towards goal!`, 'exciting');
    } else {
      const mate = teammates.sort((a, b) => Math.abs(gx - a.pos.x) - Math.abs(gx - b.pos.x))[0];
      kickBall(state, taker, mate ? mate.pos.x + dir * 2 : gx - dir * 18, mate ? mate.pos.z : 0, 18.0, 3.2, 0, 0, 'pass');
    }
  } else if (sp.type === 'penalty') {
    const gx = dir * PITCH.HALF_LENGTH;
    const targetZ = isHumanTurn
      ? clamp(input.moveZ * 3.1, -3.1, 3.1)
      : (nextRand(state) < 0.5 ? -1 : 1) * randRange(state, 1.4, 3.0);
    const pwr = isHumanTurn && input.shootHoldTime > 0.1 ? clamp(input.shootHoldTime / 0.85, 0.45, 1) : 0.76;
    const speed = 22 + pwr * 11;
    const loft = isHumanTurn && input.chip ? 4.8 : 2.1 + pwr * 1.4;
    kickBall(state, taker, gx, targetZ, speed, loft, isHumanTurn && input.finesse ? Math.sign(targetZ) * 4 * dir : 0, 0, 'shot');
    pushCommentary(state, `${taker.data.name} steps up from the spot...`, 'exciting');
  }

  state.setPiece = null;
  state.phase = 'live';
  if (state.settings.controlSide !== 'spectate') {
    selectBestControlledPlayer(state);
  }
}

function recordReplayFrame(state: MatchState): void {
  const frame: ReplayFrame = {
    time: state.clockSeconds,
    ball: {
      x: state.ball.pos.x,
      y: state.ball.pos.y,
      z: state.ball.pos.z,
      spinX: state.ball.spin.x,
      spinY: state.ball.spin.y,
    },
    players: state.players.map((p) => ({
      id: p.id,
      x: p.pos.x,
      y: p.pos.y,
      z: p.pos.z,
      facing: p.facing,
      action: p.action,
      animPhase: p.animPhase,
      redCarded: p.redCarded,
      subbedOut: p.subbedOut,
    })),
  };
  state.replayBuffer.push(frame);
  if (state.replayBuffer.length > 210) {
    state.replayBuffer.shift();
  }
}

function handleGoalScored(state: MatchState, goalEnd: 'left' | 'right'): void {
  // goalEnd === 'right' means ball went into +X goal => team attacking +X scored
  const scoringTeam: 'home' | 'away' = state.homeAttackDir === 1 ? (goalEnd === 'right' ? 'home' : 'away') : goalEnd === 'left' ? 'home' : 'away';
  const concedingTeam = getOpponent(scoringTeam);

  state.ball.inGoal = goalEnd === 'left' ? (state.homeAttackDir === 1 ? 'home' : 'away') : state.homeAttackDir === 1 ? 'away' : 'home';
  releaseBall(state);

  if (scoringTeam === 'home') state.homeScore += 1;
  else state.awayScore += 1;

  const lastTouch = findPlayer(state, state.ball.lastTouchPlayerId);
  const isOwnGoal = lastTouch && lastTouch.team === concedingTeam;
  let scorerName = getTeamData(state, scoringTeam).shortName;
  let scorerId = '';

  if (lastTouch) {
    scorerId = lastTouch.id;
    scorerName = lastTouch.data.name;
    if (!isOwnGoal) {
      lastTouch.stats.goals += 1;
      lastTouch.stats.rating = clamp(lastTouch.stats.rating + 1.15, 4.0, 10.0);
      // Credit assist if different teammate passed recently
      // (the window is 8 s of real play, converted to the compressed match clock)
      const assister = findPlayer(state, state.ball.lastPasserId);
      if (assister && assister.id !== lastTouch.id && assister.team === scoringTeam && state.clockSeconds - state.ball.lastPassTime < 8 * matchTimeScale(state)) {
        assister.stats.assists += 1;
        assister.stats.rating = clamp(assister.stats.rating + 0.65, 4.0, 10.0);
      }
    } else {
      lastTouch.stats.rating = clamp(lastTouch.stats.rating - 1.2, 4.0, 10.0);
    }
  }
  state.lastGoalScorerId = scorerId || null;

  // Increase stoppage time for goals
  state.stoppageMinutes = Math.min(6, state.stoppageMinutes + 0.5);

  pushEvent(state, {
    minute: state.matchMinute,
    period: state.period,
    team: scoringTeam,
    playerId: scorerId,
    playerName: scorerName,
    type: isOwnGoal ? 'own-goal' : 'goal',
    detail: isOwnGoal ? 'Own Goal' : undefined,
  });

  // Celebrations
  for (const p of activePlayers(state, scoringTeam)) {
    p.action = 'celebrate';
    p.actionTimer = 2.6;
    p.vel = { x: 0, y: 0, z: 0 };
  }

  pushAudio(state, 'whistle-goal', 0.9);
  pushAudio(state, 'net-swish', 0.9);
  pushAudio(state, 'goal-roar', 1.0);

  showBanner(
    state,
    isOwnGoal ? 'OWN GOAL' : 'GOAL!',
    `${scorerName}  ·  ${state.homeScore} – ${state.awayScore}`,
    2.6,
  );
  pushCommentary(
    state,
    isOwnGoal
      ? `Oh no! Unfortunate own goal from ${scorerName}! It's ${state.homeScore}-${state.awayScore}!`
      : `GOAL! ${scorerName} finds the back of the net for ${getTeamData(state, scoringTeam).name}! ${state.homeScore}-${state.awayScore}!`,
    'goal',
  );

  state.phase = 'goal';
  state.phaseTimer = 2.3;
  state.replayReturnPhase = 'kickoff';
}

function handleOutOfBounds(state: MatchState, outType: 'touchline' | 'goal-line-left' | 'goal-line-right'): void {
  const lastTeam = state.ball.lastTouchTeam || 'home';
  const opp = getOpponent(lastTeam);

  if (outType === 'touchline') {
    triggerSetPiece(state, 'throw-in', opp, { x: state.ball.pos.x, y: 0, z: state.ball.pos.z });
    return;
  }

  const leftDefendingTeam: 'home' | 'away' = state.homeAttackDir === 1 ? 'home' : 'away';
  const defendingTeam = outType === 'goal-line-left' ? leftDefendingTeam : getOpponent(leftDefendingTeam);
  const attackingTeam = getOpponent(defendingTeam);

  if (lastTeam === defendingTeam) {
    triggerSetPiece(state, 'corner', attackingTeam, { x: state.ball.pos.x, y: 0, z: state.ball.pos.z });
  } else {
    triggerSetPiece(state, 'goal-kick', defendingTeam, { x: state.ball.pos.x, y: 0, z: state.ball.pos.z });
  }
}

function issueFoul(state: MatchState, fouler: PlayerState, victim: PlayerState, isSlide: boolean): void {
  const fouledTeam = victim.team;
  fouler.stats.fouls += 1;
  state.stats[fouler.team].fouls += 1;
  fouler.stats.rating = clamp(fouler.stats.rating - 0.3, 4.0, 10.0);

  victim.action = 'fall';
  victim.actionTimer = 0.7;
  victim.stunTimer = 0.55;

  // Check if inside fouler's own penalty box => PENALTY!
  const foulerDefDir = -getAttackDir(state, fouler.team);
  const inOwnBoxX = foulerDefDir === 1 ? victim.pos.x > PITCH.HALF_LENGTH - PITCH.PENALTY_BOX_DEPTH : victim.pos.x < -(PITCH.HALF_LENGTH - PITCH.PENALTY_BOX_DEPTH);
  const inOwnBoxZ = Math.abs(victim.pos.z) <= PITCH.PENALTY_BOX_HALF_WIDTH;
  const isPenalty = inOwnBoxX && inOwnBoxZ;

  // Last-man DOGSO check
  const atkDir = getAttackDir(state, victim.team);
  const defendersAhead = activePlayers(state, fouler.team).filter(
    (d) => d.id !== fouler.id && d.assignedPosition !== 'GK' && d.pos.x * atkDir > victim.pos.x * atkDir,
  ).length;
  const isClearChance = defendersAhead === 0 && victim.pos.x * atkDir > 12;

  const r = nextRand(state);
  const straightRed = (isSlide && isClearChance && r < 0.65) || (isSlide && r < 0.08);
  const yellow = !straightRed && ((isSlide && r < 0.62) || (!isSlide && r < 0.24) || isClearChance);

  if (straightRed) {
    fouler.redCarded = true;
    fouler.stats.redCards += 1;
    state.stats[fouler.team].redCards += 1;
    fouler.stats.rating = clamp(fouler.stats.rating - 1.5, 4.0, 10.0);
    pushEvent(state, { minute: state.matchMinute, period: state.period, team: fouler.team, playerId: fouler.id, playerName: fouler.data.name, type: 'red', detail: 'Straight Red' });
    pushAudio(state, 'card', 0.9);
    pushCommentary(state, `RED CARD! ${fouler.data.name} is sent off for a reckless challenge!`, 'card');
  } else if (yellow) {
    fouler.yellowCards += 1;
    fouler.stats.yellowCards += 1;
    state.stats[fouler.team].yellowCards += 1;
    pushAudio(state, 'card', 0.7);
    if (fouler.yellowCards >= 2) {
      fouler.redCarded = true;
      fouler.stats.redCards += 1;
      state.stats[fouler.team].redCards += 1;
      pushEvent(state, { minute: state.matchMinute, period: state.period, team: fouler.team, playerId: fouler.id, playerName: fouler.data.name, type: 'red', detail: 'Second Yellow' });
      pushCommentary(state, `SECOND YELLOW! ${fouler.data.name} marches off! Down to ${activePlayers(state, fouler.team).length} men!`, 'card');
    } else {
      pushEvent(state, { minute: state.matchMinute, period: state.period, team: fouler.team, playerId: fouler.id, playerName: fouler.data.name, type: 'yellow' });
      pushCommentary(state, `Yellow card shown to ${fouler.data.name} for that foul.`, 'card');
    }
  } else {
    pushCommentary(state, `Whistle blown — foul by ${fouler.data.name}.`, 'normal');
  }

  state.stoppageMinutes = Math.min(6, state.stoppageMinutes + 0.3);

  if (isPenalty) {
    triggerSetPiece(state, 'penalty', fouledTeam, victim.pos);
    pushCommentary(state, `PENALTY! ${fouler.data.name} brings down ${victim.data.name} in the box!`, 'exciting');
  } else {
    triggerSetPiece(state, 'free-kick', fouledTeam, victim.pos);
  }
}

function attemptTackle(state: MatchState, tackler: PlayerState, isSlide: boolean): void {
  if (tackler.tackleCooldown > 0 || tackler.stunTimer > 0) return;
  const reach = isSlide ? PHYSICS.SLIDE_REACH : PHYSICS.TACKLE_REACH;
  tackler.action = isSlide ? 'slide' : 'tackle';
  tackler.actionTimer = isSlide ? 0.45 : 0.28;
  tackler.tackleCooldown = isSlide ? 0.95 : 0.55;

  if (isSlide) {
    // Lunge forward
    tackler.vel.x = Math.cos(tackler.facing) * 8.2;
    tackler.vel.z = Math.sin(tackler.facing) * 8.2;
    tackler.stamina = Math.max(5, tackler.stamina - 3.5);
  }

  const owner = findPlayer(state, state.ball.ownerId);
  // A keeper holding the ball inside his own area has it in his hands: it cannot be challenged.
  const keeperHolding =
    !!owner &&
    owner.assignedPosition === 'GK' &&
    Math.abs(owner.pos.x - -getAttackDir(state, owner.team) * PITCH.HALF_LENGTH) <= PITCH.PENALTY_BOX_DEPTH &&
    Math.abs(owner.pos.z) <= PITCH.PENALTY_BOX_HALF_WIDTH;
  if (owner && owner.team !== tackler.team && !keeperHolding) {
    const d = distXZ(tackler.pos, owner.pos);
    if (d <= reach) {
      // only a challenge that reaches the carrier counts as a tackle
      tackler.stats.tackles += 1;
      state.stats[tackler.team].tackles += 1;
      const diff = DIFFICULTY_CONFIG[state.settings.difficulty];
      const defSkill = getEffectiveAttr(tackler, 'defending') / 100;
      const dribSkill = getEffectiveAttr(owner, 'dribbling') / 100;
      const cleanChance = clamp(
        (isSlide ? diff.tackleCleanChance - 0.14 : diff.tackleCleanChance) + (defSkill - dribSkill) * 0.22,
        0.35,
        0.92,
      );
      if (nextRand(state) < cleanChance) {
        // Clean dispossession
        tackler.stats.tacklesWon += 1;
        tackler.stats.rating = clamp(tackler.stats.rating + 0.15, 4.0, 10.0);
        owner.stunTimer = 0.32;
        owner.action = 'fall';
        owner.actionTimer = 0.35;
        giveBall(state, tackler);
        pushAudio(state, 'tackle', 0.8);
      } else {
        issueFoul(state, tackler, owner, isSlide);
      }
      return;
    }
  }

  // Loose ball interception lunge (only to cut out the other team's ball; a team-mate's pass is
  // collected normally, so offside is still checked)
  if (!state.ball.ownerId && state.ball.lastTouchTeam !== tackler.team && distXZ(tackler.pos, state.ball.pos) <= reach && state.ball.pos.y < 1.3) {
    giveBall(state, tackler);
    pushAudio(state, 'tackle', 0.55);
  }
}

/** Is the loose ball, on its current line, going to cross `team`'s goal line between the posts? */
function shotOnTargetFor(state: MatchState, team: 'home' | 'away'): boolean {
  const ball = state.ball;
  const goalX = -getAttackDir(state, team) * PITCH.HALF_LENGTH;
  if (Math.abs(ball.vel.x) < 0.5 || (goalX - ball.pos.x) * ball.vel.x <= 0) return false;
  const t = (goalX - ball.pos.x) / ball.vel.x;
  return Math.abs(ball.pos.z + ball.vel.z * t) <= PITCH.GOAL_HALF_WIDTH + 0.3;
}

function keeperReflex(state: MatchState, gk: PlayerState): number {
  return ((gk.data.attributes.gkReflex ?? gk.data.ovr) / 100) * DIFFICULTY_CONFIG[state.settings.difficulty].gkReflexMult;
}

function keeperSaveChance(state: MatchState, gk: PlayerState): number {
  const shotSpeed = Math.hypot(state.ball.vel.x, state.ball.vel.y, state.ball.vel.z);
  return clamp(0.46 + keeperReflex(state, gk) * 0.42 - (shotSpeed - 18) * 0.015, 0.22, 0.92);
}

/** A save is by definition a shot on target: make sure the shot was counted as one. */
function creditShotOnTargetForSave(state: MatchState): void {
  if (state.ball.lastShotOnTarget !== false) return;
  const shooter = findPlayer(state, state.ball.lastTouchPlayerId);
  if (shooter) {
    shooter.stats.shotsOnTarget += 1;
    state.stats[shooter.team].shotsOnTarget += 1;
  }
  state.ball.lastShotOnTarget = true;
}

/** Did the current loose ball come from a shot? (A ball of unknown origin is treated as one.) */
function ballIsFromShot(state: MatchState): boolean {
  return state.ball.lastShotOnTarget !== undefined || !state.ball.lastTouchPlayerId;
}

function creditSave(state: MatchState, gk: PlayerState, ratingBonus: number, withEvent: boolean): void {
  creditShotOnTargetForSave(state);
  gk.stats.saves += 1;
  state.stats[gk.team].saves += 1;
  gk.stats.rating = clamp(gk.stats.rating + ratingBonus, 4.0, 10.0);
  if (withEvent) {
    pushEvent(state, { minute: state.matchMinute, period: state.period, team: gk.team, playerId: gk.id, playerName: gk.data.name, type: 'save' });
  }
}

function updateGoalkeeper(state: MatchState, gk: PlayerState, dt: number): void {
  const dir = getAttackDir(state, gk.team); // attacking dir
  const defGoalX = -dir * PITCH.HALF_LENGTH;
  const ball = state.ball;
  const diff = DIFFICULTY_CONFIG[state.settings.difficulty];
  const reflex = (gk.data.attributes.gkReflex ?? gk.data.ovr) / 100 * diff.gkReflexMult;

  // If GK holds the ball, quickly distribute
  if (ball.ownerId === gk.id) {
    gk.aiDecisionTimer -= dt;
    gk.vel.x = 0;
    gk.vel.z = 0;
    gk.facing = dir === 1 ? 0 : Math.PI;
    if (gk.aiDecisionTimer <= 0) {
      const teammates = activePlayers(state, gk.team).filter((p) => p.id !== gk.id);
      const safe = teammates.sort((a, b) => Math.abs(a.pos.x - gk.pos.x) - Math.abs(b.pos.x - gk.pos.x));
      const choice = nextRand(state) < 0.55 ? safe[1] || safe[0] : teammates[Math.floor(nextRand(state) * teammates.length)];
      const tx = choice ? choice.pos.x + dir * 4 : 0;
      const tz = choice ? choice.pos.z : 0;
      const d = Math.hypot(tx - gk.pos.x, tz - gk.pos.z);
      kickBall(state, gk, tx, tz, clamp(d * 0.72 + 8, 12, 27), d > 24 ? 6.8 : 0.8, 0, 0, 'pass');
      gk.aiDecisionTimer = 0.85;
    }
    return;
  }

  // If ball is loose inside own penalty box and slow, rush out to claim it
  const distBallGoal = Math.abs(ball.pos.x - defGoalX);
  // (never straight after his own kick: the keeper must not chase down and re-catch his own distribution)
  const ownKickMovingAway = ball.lastTouchPlayerId === gk.id && Math.hypot(ball.vel.x, ball.vel.z) > 4;
  if (!ball.ownerId && gk.kickCooldown <= 0 && !ownKickMovingAway && distBallGoal < 15.5 && Math.abs(ball.pos.z) < 16 && ball.vel.x * dir > -2.5) {
    const moveSpeed = 6.2 + reflex * 1.4;
    const dx = ball.pos.x - gk.pos.x;
    const dz = ball.pos.z - gk.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.25) {
      gk.vel.x = (dx / d) * moveSpeed;
      gk.vel.z = (dz / d) * moveSpeed;
      gk.facing = Math.atan2(dz, dx);
    }
    if (d < PHYSICS.GK_CATCH_REACH && ball.pos.y < 2.3) {
      // only a claim of an opponent's shot counts as a save
      if (ball.lastTouchTeam && ball.lastTouchTeam !== gk.team && ballIsFromShot(state) && Math.hypot(ball.vel.x, ball.vel.z) > 10) {
        creditSave(state, gk, 0.45, false);
        pushAudio(state, 'save', 0.9);
        pushCommentary(state, `Great claim by ${gk.data.name}!`, 'exciting');
      }
      gk.action = 'gk-catch';
      gk.actionTimer = 0.45;
      gk.aiDecisionTimer = 0.75;
      giveBall(state, gk);
    }
    return;
  }

  // Shot coming toward goal -> dive / parry!
  // (only for shots that are on target: a keeper does not dive at, or parry, a ball going wide)
  const ballHeadingIn = ball.vel.x * -dir > 7.5 && distBallGoal < 42;
  if (!ball.ownerId && ballHeadingIn && shotOnTargetFor(state, gk.team)) {
    const tToGk = (gk.pos.x - ball.pos.x) / (Math.abs(ball.vel.x) > 0.5 ? ball.vel.x : -dir);
    if (tToGk > 0 && tToGk < 0.95) {
      const predZ = clamp(ball.pos.z + ball.vel.z * tToGk, -PITCH.GOAL_HALF_WIDTH + 0.2, PITCH.GOAL_HALF_WIDTH - 0.2);
      const diveSpeed = 7.4 + reflex * 3.8;
      const dz = predZ - gk.pos.z;
      gk.vel.z = clamp(dz * 7.2, -diveSpeed, diveSpeed);
      gk.vel.x = clamp((defGoalX + dir * 2.2 - gk.pos.x) * 3.0, -3.5, 3.5);
      if (Math.abs(dz) > 0.7) {
        gk.action = dz > 0 ? 'gk-dive-right' : 'gk-dive-left';
        gk.actionTimer = 0.45;
      }

      const dBall = distXZ(gk.pos, ball.pos);
      const reach = (gk.action.startsWith('gk-dive') ? PHYSICS.GK_DIVE_REACH : PHYSICS.GK_CATCH_REACH) * (0.78 + reflex * 0.25);
      // One save attempt per shot (not one per frame), also at a ball deflected goalwards by a team-mate
      if (dBall <= reach && ball.pos.y <= PITCH.GOAL_HEIGHT + 0.45 && ball.lastTouchPlayerId !== gk.id && !ball.saveRolled) {
        ball.saveRolled = true;
        // Save probability scaled by shot speed vs reflex
        const shotSpeed = Math.hypot(ball.vel.x, ball.vel.y, ball.vel.z);
        const saveChance = keeperSaveChance(state, gk);
        if (nextRand(state) < saveChance) {
          if (ball.lastTouchTeam !== gk.team && ballIsFromShot(state)) creditSave(state, gk, 0.55, true);
          pushAudio(state, 'save', 0.95);
          if (shotSpeed < 19 && nextRand(state) < 0.55) {
            giveBall(state, gk);
            gk.action = 'gk-catch';
            gk.actionTimer = 0.45;
            gk.aiDecisionTimer = 0.8;
            pushCommentary(state, `${gk.data.name} holds onto it cleanly!`, 'normal');
          } else {
            // Parry wide away from goal
            const parrySide = ball.pos.z >= 0 ? 1 : -1;
            ball.vel.x = dir * randRange(state, 5.5, 11.5);
            ball.vel.z = parrySide * randRange(state, 6.5, 13.5);
            ball.vel.y = randRange(state, 2.0, 4.8);
            ball.lastTouchTeam = gk.team;
            ball.lastTouchPlayerId = gk.id;
            ball.lastShotOnTarget = undefined;
            ball.lastPasserId = null; // a save ends the move: no assist for the rebound
            ball.lastPasserTeam = null;
            // (a deliberate save does not reset offside, so the snapshot is kept)
            pushCommentary(state, `WHAT A SAVE by ${gk.data.name}! Parried away!`, 'exciting');
          }
          return;
        }
      }
    }
  }

  // Default angle-bisector positioning
  const idealX = defGoalX + dir * clamp(2.1 + Math.max(0, 32 - distBallGoal) * 0.08, 1.8, 5.2);
  const ratio = clamp(Math.abs(ball.pos.z) / Math.max(8, distBallGoal), 0, 1);
  const idealZ = clamp(Math.sign(ball.pos.z) * ratio * (PITCH.GOAL_HALF_WIDTH - 0.55), -PITCH.GOAL_HALF_WIDTH + 0.55, PITCH.GOAL_HALF_WIDTH - 0.55);
  const dx = idealX - gk.pos.x;
  const dz = idealZ - gk.pos.z;
  const d = Math.hypot(dx, dz);
  if (d > 0.2) {
    const spd = Math.min(6.4, d * 5.0);
    gk.vel.x = (dx / d) * spd;
    gk.vel.z = (dz / d) * spd;
  } else {
    gk.vel.x *= 0.6;
    gk.vel.z *= 0.6;
  }
  gk.facing = Math.atan2(ball.pos.z - gk.pos.z, ball.pos.x - gk.pos.x);
}

function findBestPassTarget(state: MatchState, passer: PlayerState, isThrough: boolean, aim?: { x: number; z: number }): PlayerState | null {
  const dir = getAttackDir(state, passer.team);
  const mates = activePlayers(state, passer.team).filter((m) => m.id !== passer.id && m.assignedPosition !== 'GK');
  const opps = activePlayers(state, getOpponent(passer.team));

  let best: PlayerState | null = null;
  let bestScore = -Infinity;

  for (const m of mates) {
    const d = distXZ(passer.pos, m.pos);
    if (d < 4 || d > 44) continue;
    // a human aim restricts the choice to team-mates roughly in that direction
    if (aim && ((m.pos.x - passer.pos.x) * aim.x + (m.pos.z - passer.pos.z) * aim.z) / d < 0.35) continue;
    const progress = (m.pos.x - passer.pos.x) * dir;
    // Check lane interception
    let blocked = 0;
    const mx = m.pos.x - passer.pos.x;
    const mz = m.pos.z - passer.pos.z;
    const lenSq = mx * mx + mz * mz;
    for (const o of opps) {
      const t = clamp(((o.pos.x - passer.pos.x) * mx + (o.pos.z - passer.pos.z) * mz) / Math.max(1e-3, lenSq), 0, 1);
      const px = passer.pos.x + mx * t;
      const pz = passer.pos.z + mz * t;
      const laneDist = Math.hypot(o.pos.x - px, o.pos.z - pz);
      if (laneDist < 2.2) blocked += 1;
    }
    const nearestOpp = Math.min(...opps.map((o) => distXZ(o.pos, m.pos)), 30);
    const spaceBonus = clamp(nearestOpp * 1.4, 0, 12);
    const distPenalty = Math.abs(d - (isThrough ? 20 : 13)) * 0.45;
    const score = progress * (isThrough ? 0.9 : 0.48) + spaceBonus - blocked * 11 - distPenalty;
    if (score > bestScore) {
      bestScore = score;
      best = m;
    }
  }
  return best;
}

function updateHumanPlayer(state: MatchState, p: PlayerState, input: ControlInput, dt: number): void {
  const dir = getAttackDir(state, p.team);
  const wm = WEATHER_MODIFIERS[state.settings.weather];
  const paceAttr = getEffectiveAttr(p, 'pace');
  const dribAttr = getEffectiveAttr(p, 'dribbling');
  const passAttr = getEffectiveAttr(p, 'passing');
  const shootAttr = getEffectiveAttr(p, 'shooting');
  const assist: AssistLevel = state.settings.assistLevel ?? 'assisted';

  const moveLen = Math.hypot(input.moveX, input.moveZ);
  const hasDir = moveLen > 0.1;
  const nx = hasDir ? input.moveX / Math.max(1, moveLen) : 0;
  const nz = hasDir ? input.moveZ / Math.max(1, moveLen) : 0;

  const sprinting = input.sprint && p.stamina > 8 && hasDir;
  p.isSprinting = sprinting;
  const baseSpeed = 5.4 + (paceAttr / 100) * 3.1;
  const dribblePenalty = p.hasBall ? 0.92 + (dribAttr / 100) * 0.06 : 1.0;
  const speed = baseSpeed * (sprinting ? 1.24 : 1.0) * dribblePenalty * wm.playerSpeedMult;

  if (hasDir) {
    p.vel.x = p.vel.x + (nx * speed - p.vel.x) * clamp(dt * 12, 0, 1);
    p.vel.z = p.vel.z + (nz * speed - p.vel.z) * clamp(dt * 12, 0, 1);
    p.facing = lerpAngle(p.facing, Math.atan2(nz, nx), clamp(dt * 14, 0, 1));
    p.action = sprinting ? 'sprint' : 'run';
  } else {
    p.vel.x *= Math.pow(0.08, dt);
    p.vel.z *= Math.pow(0.08, dt);
    if (p.actionTimer <= 0) p.action = 'idle';
  }

  // Skill move burst
  if (input.skillMoveJustPressed && p.hasBall && p.stamina > 12) {
    const f = p.facing;
    p.vel.x = Math.cos(f) * speed * 1.38;
    p.vel.z = Math.sin(f) * speed * 1.38;
    p.stamina = Math.max(0, p.stamina - 4.5);
    pushCommentary(state, `${p.data.name} drops a shoulder with quick footwork!`, 'normal');
  }

  // Charge UI gauge when holding shoot
  if (p.hasBall && input.shoot) {
    state.chargePower = clamp(input.shootHoldTime / 0.85, 0, 1);
  } else {
    state.chargePower = 0;
  }

  if (p.hasBall) {
    // Shooting!
    if (input.shootJustReleased) {
      const gx = dir * PITCH.HALF_LENGTH;
      const pwr = clamp(input.shootHoldTime / 0.85, 0.25, 1.0);
      let targetX = gx;
      let targetZ: number;
      if (assist === 'manual') {
        // Manual: the shot goes exactly where the stick (or the player's facing) points, extended to
        // the goal line, plus an error that grows with power and distance and shrinks with shooting skill.
        const ax = hasDir ? nx : Math.cos(p.facing);
        const az = hasDir ? nz : Math.sin(p.facing);
        const toLine = (gx - p.pos.x) * ax > 0.5 && Math.abs(ax) > 0.05 ? (gx - p.pos.x) / ax : Infinity;
        const spread = (0.012 + pwr * 0.03) * (1.25 - shootAttr / 130);
        if (Number.isFinite(toLine) && toLine < 70) {
          targetZ = p.pos.z + az * toLine + randRange(state, -1, 1) * spread * toLine;
        } else {
          // Aiming away from goal: kick along the aim.
          targetX = p.pos.x + ax * 30;
          targetZ = p.pos.z + az * 30;
        }
      } else {
        const aimOffset = clamp(input.moveZ * 3.0, -3.15, 3.15);
        targetZ = Math.abs(input.moveZ) > 0.15 ? aimOffset : randRange(state, -2.5, 2.5);
        if (assist === 'semi') {
          // Semi: aimed at goal, but the stick can pull it wide and a small skill-based error is added.
          const distGoal = Math.hypot(gx - p.pos.x, p.pos.z);
          const base = Math.abs(input.moveZ) > 0.15 ? clamp(input.moveZ * 4.6, -4.8, 4.8) : targetZ;
          const err = randRange(state, -1, 1) * distGoal * 0.025 * (1.2 - shootAttr / 150) * (0.6 + pwr * 0.6);
          targetZ = base + err;
        }
      }
      const speedShot = 18.5 + pwr * 15.0 + (shootAttr / 100) * 3.5;
      const loft = input.chip ? 6.6 + pwr * 2.5 : input.finesse ? 2.5 + pwr * 2.8 : 1.6 + pwr * 3.9;
      // curl sign follows the attack direction so the shot bends the same way at both ends
      const spinY = input.finesse ? (targetZ >= 0 ? 5.8 : -5.8) * dir : 0;
      const spinX = input.finesse ? -1.8 : 1.2;
      kickBall(state, p, targetX, targetZ, speedShot, loft, spinY, spinX, 'shot');
      state.chargePower = 0;
      return;
    }

    // Passing
    if (input.passJustPressed) {
      const aimX = hasDir ? nx : Math.cos(p.facing);
      const aimZ = hasDir ? nz : Math.sin(p.facing);
      const mates = activePlayers(state, p.team).filter((m) => m.id !== p.id);
      let target: PlayerState | null = null;
      let bestScore = -Infinity;
      // Assisted picks the best mate in a wide cone; semi only looks close to the aim; manual never targets.
      const minDot = assist === 'semi' ? 0.82 : 0.15;
      const dirWeight = assist === 'semi' ? 40 : 18;
      for (const m of assist === 'manual' ? [] : mates) {
        const dx = m.pos.x - p.pos.x;
        const dz = m.pos.z - p.pos.z;
        const d = Math.hypot(dx, dz);
        if (d < 2.5 || d > 42) continue;
        const dot = (dx * aimX + dz * aimZ) / d;
        const score = dot * dirWeight - d * 0.25;
        if (score > bestScore && dot > minDot) {
          bestScore = score;
          target = m;
        }
      }
      if (assist === 'manual') {
        // Manual: straight along the aim; holding sprint plays it longer and firmer.
        const len = input.sprint ? 26 : 16;
        const err = randRange(state, -1, 1) * 0.06 * (1.2 - passAttr / 150);
        const ang = Math.atan2(aimZ, aimX) + err;
        kickBall(state, p, p.pos.x + Math.cos(ang) * len, p.pos.z + Math.sin(ang) * len, input.sprint ? 21 : 16.5, 0.25, 0, 0, 'pass');
      } else if (target) {
        const d = distXZ(p.pos, target.pos);
        const passSpeed = clamp(10.5 + d * 0.58 + (passAttr / 100) * 2.5, 11, 25);
        kickBall(state, p, target.pos.x + target.vel.x * 0.22, target.pos.z + target.vel.z * 0.22, passSpeed, 0.25, 0, 0, 'pass');
      } else {
        kickBall(state, p, p.pos.x + aimX * 16, p.pos.z + aimZ * 16, 16.5, 0.25, 0, 0, 'pass');
      }
      return;
    }

    // Through ball
    if (input.throughJustPressed) {
      const mate = assist === 'manual' ? null : findBestPassTarget(state, p, true, hasDir ? { x: nx / Math.hypot(nx, nz), z: nz / Math.hypot(nx, nz) } : undefined);
      if (mate) {
        const tx = mate.pos.x + dir * 9.5;
        const tz = mate.pos.z;
        kickBall(state, p, tx, tz, clamp(distXZ(p.pos, { x: tx, y: 0, z: tz }) * 0.8 + 8, 13, 27), 0.35, 0, 0, 'through');
      } else {
        const ax = hasDir ? nx : Math.cos(p.facing);
        const az = hasDir ? nz : Math.sin(p.facing);
        kickBall(state, p, p.pos.x + ax * 22, p.pos.z + az * 22, 19.5, 0.35, 0, 0, 'through');
      }
      return;
    }

    // Lob / Cross
    if (input.lobJustPressed) {
      const gx = dir * PITCH.HALF_LENGTH;
      // Manual never auto-crosses: the lob goes where you aim.
      const inCrossZone = assist !== 'manual' && p.pos.x * dir > 24 && Math.abs(p.pos.z) > 15;
      if (inCrossZone) {
        kickBall(state, p, gx - dir * 10, randRange(state, -4, 4), 21.0, 7.0, Math.sign(-p.pos.z) * 4.2 * dir, 0, 'lob');
        pushCommentary(state, `${p.data.name} whips a cross into the box!`, 'exciting');
      } else {
        const tx = p.pos.x + (hasDir ? nx : Math.cos(p.facing)) * 28;
        const tz = p.pos.z + (hasDir ? nz : Math.sin(p.facing)) * 28;
        kickBall(state, p, tx, tz, 22.0, 7.5, 0, 0, 'lob');
      }
    }
  } else {
    // Defending actions
    if (input.throughJustPressed) {
      attemptTackle(state, p, true);
    } else if (input.shootJustReleased || input.passJustPressed) {
      if (distXZ(p.pos, state.ball.pos) < 2.9) {
        attemptTackle(state, p, false);
      } else if (input.passJustPressed) {
        selectBestControlledPlayer(state, true);
      }
    }
  }
}

function updateOutfieldAI(state: MatchState, p: PlayerState, dt: number): void {
  const dir = getAttackDir(state, p.team);
  const tactics = getTeamTactics(state, p.team);
  const diff = DIFFICULTY_CONFIG[state.settings.difficulty];
  const wm = WEATHER_MODIFIERS[state.settings.weather];
  const opp = getOpponent(p.team);
  const owner = findPlayer(state, state.ball.ownerId);
  const teamHasBall = owner ? owner.team === p.team : state.ball.lastTouchTeam === p.team;

  const pace = getEffectiveAttr(p, 'pace');
  const baseSpeed = (5.0 + (pace / 100) * 2.9) * diff.aiSpeedMult * wm.playerSpeedMult;

  if (p.hasBall) {
    p.aiDecisionTimer -= dt;
    const gx = dir * PITCH.HALF_LENGTH;
    const distGoal = Math.hypot(gx - p.pos.x, p.pos.z);
    const shootAttr = getEffectiveAttr(p, 'shooting');
    const passAttr = getEffectiveAttr(p, 'passing');

    // Nearest opposing defender
    const opps = activePlayers(state, opp);
    const nearestOpp = opps.reduce((min, o) => Math.min(min, distXZ(o.pos, p.pos)), 99);

    if (p.aiDecisionTimer <= 0) {
      p.aiDecisionTimer = diff.aiReaction * randRange(state, 0.85, 1.35);

      // Shoot when in range and good angle
      if (distGoal < 24 && Math.abs(p.pos.z) < 18 && (distGoal < 14 || nextRand(state) < 0.34 + (24 - distGoal) * 0.025)) {
        const errRad = ((diff.shotErrorDeg * Math.PI) / 180) * (1.2 - shootAttr / 150);
        const aimZ = randRange(state, -PITCH.GOAL_HALF_WIDTH + 0.5, PITCH.GOAL_HALF_WIDTH - 0.5) + randRange(state, -1, 1) * Math.sin(errRad) * distGoal * 0.4;
        const speedShot = randRange(state, 22, 31) * (0.88 + shootAttr / 500);
        const loft = randRange(state, 1.8, 4.6);
        const finesse = nextRand(state) < 0.35;
        kickBall(state, p, gx, aimZ, speedShot, loft, finesse ? Math.sign(aimZ) * 4.5 * dir : 0, 0, 'shot');
        return;
      }

      // Crossing from wing near box
      if (p.pos.x * dir > 31 && Math.abs(p.pos.z) > 16 && nextRand(state) < (tactics.attackingStyle === 'wing-play' ? 0.65 : 0.42)) {
        kickBall(state, p, gx - dir * 9.5, randRange(state, -4, 4), 20.5, 6.8, -Math.sign(p.pos.z) * 4.0 * dir, 0, 'lob');
        return;
      }

      // Pass if pressured or strategic build-up
      const passProb = nearestOpp < 4.5 ? 0.68 : tactics.attackingStyle === 'possession' ? 0.52 : 0.34;
      if (nextRand(state) < passProb) {
        const through = tactics.attackingStyle === 'counter' && nextRand(state) < 0.45;
        const target = findBestPassTarget(state, p, through);
        if (target) {
          const errRad = ((diff.passErrorDeg * Math.PI) / 180) * (1.15 - passAttr / 160);
          const leadX = through ? dir * 8 : target.vel.x * 0.25;
          const d = distXZ(p.pos, target.pos);
          const tx = target.pos.x + leadX + Math.sin(errRad) * randRange(state, -d * 0.35, d * 0.35);
          const tz = target.pos.z + Math.sin(errRad) * randRange(state, -d * 0.35, d * 0.35);
          kickBall(state, p, tx, tz, clamp(10.5 + d * 0.58, 11, 26), through ? 0.35 : 0.25, 0, 0, through ? 'through' : 'pass');
          return;
        }
      }

      // Clearance if pinned inside own penalty area
      if (p.pos.x * dir < -38 && nearestOpp < 5.0 && nextRand(state) < 0.5) {
        kickBall(state, p, p.pos.x + dir * 35, randRange(state, -18, 18), 24, 6.5, 0, 0, 'clear');
        return;
      }
    }

    // Dribble toward opponent goal while subtly weaving away from closest defender
    let tx = gx - dir * 5;
    let tz = p.pos.z * 0.6;
    if (nearestOpp < 6.0) {
      const threat = opps.sort((a, b) => distXZ(a.pos, p.pos) - distXZ(b.pos, p.pos))[0];
      const awayZ = p.pos.z >= threat.pos.z ? 1 : -1;
      tz = clamp(p.pos.z + awayZ * 8, -PITCH.HALF_WIDTH + 4, PITCH.HALF_WIDTH - 4);
    }
    const dx = tx - p.pos.x;
    const dz = tz - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.5) {
      const spd = baseSpeed * (nearestOpp > 6.5 && p.stamina > 25 ? 1.12 : 0.94);
      p.vel.x = p.vel.x + ((dx / d) * spd - p.vel.x) * clamp(dt * 8, 0, 1);
      p.vel.z = p.vel.z + ((dz / d) * spd - p.vel.z) * clamp(dt * 8, 0, 1);
      p.facing = lerpAngle(p.facing, Math.atan2(dz, dx), clamp(dt * 10, 0, 1));
      p.isSprinting = spd > baseSpeed;
      p.action = p.isSprinting ? 'sprint' : 'run';
    }
    return;
  }

  // Without ball: check if we should press the ball
  const teammates = activePlayers(state, p.team).filter((m) => m.assignedPosition !== 'GK');
  const ballDist = distXZ(p.pos, state.ball.pos);
  // the player who just kicked a loose ball (e.g. the set-piece taker) does not chase it: a team-mate goes for it
  const rankByDist = teammates
    .filter((m) => state.ball.ownerId || m.id !== state.ball.lastTouchPlayerId)
    .map((m) => ({ id: m.id, d: distXZ(m.pos, state.ball.pos) }))
    .sort((a, b) => a.d - b.d);
  const isClosest = rankByDist[0]?.id === p.id;
  const isSecondClosest = rankByDist[1]?.id === p.id;

  const pressingHigh = tactics.defensiveStyle === 'high-press' || tactics.pressing > 72;
  const shouldPress =
    (!teamHasBall && isClosest) ||
    (!state.ball.ownerId && isClosest) ||
    (!teamHasBall && isSecondClosest && pressingHigh && ballDist < 15);

  if (shouldPress) {
    const dx = state.ball.pos.x + state.ball.vel.x * 0.16 - p.pos.x;
    const dz = state.ball.pos.z + state.ball.vel.z * 0.16 - p.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.3) {
      const sprinting = d > 6 && p.stamina > 20;
      const spd = baseSpeed * (sprinting ? 1.18 : 1.0);
      p.vel.x = p.vel.x + ((dx / d) * spd - p.vel.x) * clamp(dt * 9, 0, 1);
      p.vel.z = p.vel.z + ((dz / d) * spd - p.vel.z) * clamp(dt * 9, 0, 1);
      p.facing = lerpAngle(p.facing, Math.atan2(dz, dx), clamp(dt * 12, 0, 1));
      p.isSprinting = sprinting;
      p.action = sprinting ? 'sprint' : 'run';
    }
    if (!teamHasBall && owner && d < 2.25 && p.tackleCooldown <= 0 && nextRand(state) < diff.aiPressAggression * 0.16) {
      attemptTackle(state, p, d > 1.7 && nextRand(state) < 0.25);
    }
    return;
  }

  // Tactical formation anchor shifting with ball & team tactics
  const baseAnchor = getSlotWorldAnchor(state, p.team, p.slotIndex);
  const ballShiftX = (state.ball.pos.x / PITCH.HALF_LENGTH) * (teamHasBall ? 18 : 13);
  const ballShiftZ = (state.ball.pos.z / PITCH.HALF_WIDTH) * 10;
  const lineBias = ((tactics.lineHeight - 50) / 50) * 8 * dir;
  const attackBias = teamHasBall ? (p.assignedPosition === 'FWD' ? 12 : p.assignedPosition === 'MID' ? 6 : 2) * dir : (tactics.defensiveStyle === 'low-block' ? -7 : -3) * dir;

  let tx = clamp(baseAnchor.x + ballShiftX + lineBias + attackBias, -PITCH.HALF_LENGTH + 4, PITCH.HALF_LENGTH - 4);
  const tz = clamp(baseAnchor.z + ballShiftZ, -PITCH.HALF_WIDTH + 3, PITCH.HALF_WIDTH - 3);

  // Stay onside when attacking!
  if (teamHasBall && p.assignedPosition === 'FWD') {
    const oppCoords = activePlayers(state, opp).map((o) => o.pos.x * dir).sort((a, b) => b - a);
    const secondLast = oppCoords.length >= 2 ? oppCoords[1] : PITCH.HALF_LENGTH;
    const maxAllowed = Math.max(0, state.ball.pos.x * dir, secondLast) - 0.8;
    if (tx * dir > maxAllowed) {
      tx = maxAllowed * dir;
    }
  }

  const dx = tx - p.pos.x;
  const dz = tz - p.pos.z;
  const d = Math.hypot(dx, dz);
  if (d > 1.1) {
    const spd = Math.min(baseSpeed * (d > 10 ? 1.05 : 0.82), d * 3.5);
    p.vel.x = p.vel.x + ((dx / d) * spd - p.vel.x) * clamp(dt * 7, 0, 1);
    p.vel.z = p.vel.z + ((dz / d) * spd - p.vel.z) * clamp(dt * 7, 0, 1);
    p.facing = lerpAngle(p.facing, Math.atan2(dz, dx), clamp(dt * 10, 0, 1));
    p.isSprinting = false;
    p.action = 'run';
  } else {
    p.vel.x *= Math.pow(0.1, dt);
    p.vel.z *= Math.pow(0.1, dt);
    p.facing = lerpAngle(p.facing, Math.atan2(state.ball.pos.z - p.pos.z, state.ball.pos.x - p.pos.x), clamp(dt * 8, 0, 1));
    p.action = 'idle';
  }
}

function handleBallPickup(state: MatchState): void {
  const ball = state.ball;
  if (ball.ownerId || ball.inGoal || ball.pos.y > 1.8) return;

  const ballSpeed = Math.hypot(ball.vel.x, ball.vel.z);
  const candidates = activePlayers(state).filter((p) => p.kickCooldown <= 0 && p.stunTimer <= 0);
  candidates.sort((a, b) => distXZ(a.pos, ball.pos) - distXZ(b.pos, ball.pos));

  for (const p of candidates) {
    const reach = p.assignedPosition === 'GK' ? PHYSICS.GK_CATCH_REACH : PHYSICS.DRIBBLE_REACH;
    const d = distXZ(p.pos, ball.pos);
    if (d <= reach) {
      // Check offside if the player was flagged when a team-mate last kicked the ball
      // (the snapshot only ever holds the kicker's team-mates)
      if (ball.offsideSnapshot[p.id]) {
        state.stats[p.team].offsides += 1;
        pushEvent(state, {
          minute: state.matchMinute,
          period: state.period,
          team: p.team,
          playerId: p.id,
          playerName: p.data.name,
          type: 'offside',
        });
        pushCommentary(state, `Flag goes up — ${p.data.name} is caught offside.`, 'info');
        triggerSetPiece(state, 'free-kick', getOpponent(p.team), p.pos);
        return;
      }

      // An opponent's shot reaching the keeper: one save attempt (shared with the dive logic)
      const isShotAtKeeper =
        p.assignedPosition === 'GK' &&
        ball.lastTouchTeam !== null &&
        ball.lastTouchTeam !== p.team &&
        ballSpeed > 10 &&
        ball.vel.x * getAttackDir(state, p.team) < 0;
      if (isShotAtKeeper) {
        const onTarget = shotOnTargetFor(state, p.team);
        if (!onTarget) continue; // going wide: the keeper leaves it
        if (ball.saveRolled) continue; // already beaten
        ball.saveRolled = true;
        // the ball is within his catching reach, so it is easier than a diving save
        if (nextRand(state) >= Math.min(0.97, keeperSaveChance(state, p) + 0.15)) continue;
        if (ballIsFromShot(state)) creditSave(state, p, 0.45, true);
        pushAudio(state, 'save', 0.9);
        p.action = 'gk-catch';
        p.actionTimer = 0.45;
        p.aiDecisionTimer = 0.8;
        giveBall(state, p);
        return;
      }

      // High-speed shots/clearances shouldn't magically stick to outfield foot immediately
      if (p.assignedPosition !== 'GK' && ballSpeed > 26 && nextRand(state) < 0.35) {
        ball.vel.x *= -0.25;
        ball.vel.z *= 0.45;
        ball.lastTouchTeam = p.team;
        ball.lastTouchPlayerId = p.id;
        ball.offsideSnapshot = {};
        ball.saveRolled = false; // a deflection is a new ball for the keeper
        ball.lastShotOnTarget = undefined;
        return;
      }

      // Credit completed pass! (lastPasserId is kept as the assist candidate; clearing the team
      // stops the pass from being credited twice)
      if (ball.lastPasserTeam === p.team && ball.lastPasserId && ball.lastPasserId !== p.id) {
        const passer = findPlayer(state, ball.lastPasserId);
        if (passer) {
          passer.stats.passesCompleted += 1;
          state.stats[p.team].passesCompleted += 1;
          passer.stats.rating = clamp(passer.stats.rating + 0.04, 4.0, 10.0);
        }
        ball.lastPasserTeam = null;
      }

      ball.offsideSnapshot = {};
      giveBall(state, p);
      return;
    }
  }
}

function resolvePlayerCollisions(state: MatchState): void {
  const list = activePlayers(state);
  const minDist = PHYSICS.PLAYER_RADIUS * 2;
  for (let i = 0; i < list.length; i++) {
    for (let j = i + 1; j < list.length; j++) {
      const a = list[i];
      const b = list[j];
      const dx = b.pos.x - a.pos.x;
      const dz = b.pos.z - a.pos.z;
      const d = Math.hypot(dx, dz);
      if (d < minDist && d > 1e-4) {
        const push = (minDist - d) * 0.5;
        const nx = dx / d;
        const nz = dz / d;
        a.pos.x -= nx * push;
        a.pos.z -= nz * push;
        b.pos.x += nx * push;
        b.pos.z += nz * push;
      }
    }
  }
}

function advancePeriodOrEnd(state: MatchState): void {
  const halfLenSeconds = 45 * 60;
  if (state.period === 1) {
    state.phase = 'halftime';
    state.phaseTimer = 4.0;
    state.bannerText = 'HALF TIME';
    state.bannerSubtext = `${state.homeTeam.shortName} ${state.homeScore} – ${state.awayScore} ${state.awayTeam.shortName}`;
    state.bannerTimer = 4.0;
    pushAudio(state, 'whistle-long', 0.95);
    pushCommentary(state, `Half-time whistle! Score stands at ${state.homeScore}-${state.awayScore}.`, 'info');
  } else if (state.period === 2) {
    const isDraw = state.homeScore === state.awayScore;
    if (isDraw && state.settings.extraTime) {
      state.phase = 'extra-time-break';
      state.phaseTimer = 3.0;
      showBanner(state, 'EXTRA TIME', 'Full time level — 30 minutes to come', 3.0);
      pushAudio(state, 'whistle-long', 0.95);
    } else if (isDraw && state.settings.penalties) {
      startPenaltyShootout(state);
    } else {
      finalizeMatch(state);
    }
  } else if (state.period === 3) {
    state.period = 4;
    state.homeAttackDir = state.homeAttackDir === 1 ? -1 : 1;
    state.clockSeconds = 105 * 60;
    state.stoppageMinutes = 0;
    setupKickoff(state, 'away');
    showBanner(state, 'ET 2ND HALF', 'Final 15 minutes', 2.0);
  } else {
    if (state.homeScore === state.awayScore && state.settings.penalties) {
      startPenaltyShootout(state);
    } else {
      finalizeMatch(state);
    }
  }
  void halfLenSeconds;
}

export function startSecondHalf(state: MatchState): void {
  if (state.phase === 'halftime') {
    state.period = 2;
    state.clockSeconds = 45 * 60;
    state.matchMinute = 45;
    state.stoppageMinutes = 0;
    state.homeAttackDir = state.homeAttackDir === 1 ? -1 : 1;
    for (const p of activePlayers(state)) {
      p.stamina = Math.min(100, p.stamina + 9);
    }
    setupKickoff(state, 'away');
    pushAudio(state, 'whistle-short', 0.9);
    pushCommentary(state, 'Second half is underway!', 'info');
  } else if (state.phase === 'extra-time-break') {
    state.period = 3;
    state.clockSeconds = 90 * 60;
    state.matchMinute = 90;
    state.stoppageMinutes = 0;
    state.homeAttackDir = state.homeAttackDir === 1 ? -1 : 1;
    for (const p of activePlayers(state)) {
      p.stamina = Math.min(100, p.stamina + 12);
    }
    setupKickoff(state, 'home');
    pushAudio(state, 'whistle-short', 0.9);
  }
}

function shootoutTaker(state: MatchState, pen: PenaltyShootoutState): PlayerState | undefined {
  const takerList = activePlayers(state, pen.turn);
  return takerList[pen.round % Math.max(1, takerList.length)];
}

/** Line the players up for the current kick: taker at the spot, the other side's keeper in goal, the rest in the centre circle. */
function positionShootoutPlayers(state: MatchState): void {
  const pen = state.penaltyShootout;
  if (!pen) return;
  const taker = shootoutTaker(state, pen);
  const keeper = getGK(state, getOpponent(pen.turn));
  const spotX = PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST;
  const sides = { home: 0, away: 0 };
  for (const p of activePlayers(state)) {
    p.vel = { x: 0, y: 0, z: 0 };
    p.action = 'idle';
    p.actionTimer = 0;
    p.hasBall = false;
    if (taker && p.id === taker.id) {
      p.pos = { x: spotX - 1.4, y: 0, z: 0 };
      p.facing = 0;
    } else if (keeper && p.id === keeper.id) {
      p.pos = { x: PITCH.HALF_LENGTH - 0.3, y: 0, z: 0 };
      p.facing = Math.PI;
    } else {
      const i = sides[p.team]++;
      p.pos = { x: (p.team === 'home' ? -1 : 1) * (1.2 + (i % 2) * 1.6), y: 0, z: -6 + Math.floor(i / 2) * 2.4 };
      p.facing = 0;
    }
  }
}

export function startPenaltyShootout(state: MatchState): void {
  state.phase = 'penalty-shootout';
  state.penaltyShootout = createPenaltyShootoutState(state.homeTeam, state.awayTeam);
  releaseBall(state);
  state.ball.inGoal = null;
  state.ball.pos = { x: PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST, y: PITCH.BALL_RADIUS, z: 0 };
  state.ball.vel = { x: 0, y: 0, z: 0 };
  state.ball.spin = { x: 0, y: 0, z: 0 };
  positionShootoutPlayers(state);
  showBanner(state, 'PENALTY SHOOTOUT', 'First to 5 kicks + Sudden Death', 2.5);
  pushAudio(state, 'whistle-long', 0.95);
  pushCommentary(state, 'Deadlocked! We are heading to a dramatic penalty shootout!', 'exciting');
}

function stepPenaltyShootout(state: MatchState, dt: number, input: ControlInput): void {
  const pen = state.penaltyShootout;
  if (!pen || pen.phase === 'done') return;

  const isHumanShooter = state.settings.controlSide === pen.turn;
  const isHumanKeeper = state.settings.controlSide !== 'spectate' && state.settings.controlSide !== pen.turn;

  pen.phaseTimer += dt;

  if (pen.phase === 'aiming') {
    if (isHumanShooter) {
      // camera sits behind the spot: Left/Right (moveX) steer the aim sideways, Up (moveZ < 0) raises it
      pen.aimX = clamp(pen.aimX + input.moveX * 1.45 * dt, -1, 1);
      pen.aimY = clamp(pen.aimY - input.moveZ * 1.1 * dt, 0.1, 0.95);
      if (input.shootJustReleased || input.passJustPressed) {
        pen.power = input.shootHoldTime > 0.08 ? clamp(input.shootHoldTime / 0.85, 0.35, 1.0) : 0.74;
        pen.keeperDive = Math.floor(nextRand(state) * 3 - 1) as -1 | 0 | 1;
        launchPenaltyKick(state, pen);
      }
    } else if (isHumanKeeper) {
      if (input.moveX < -0.25) pen.keeperDive = -1;
      else if (input.moveX > 0.25) pen.keeperDive = 1;
      else pen.keeperDive = 0;
      if (pen.phaseTimer >= 1.7) {
        pen.aimX = (nextRand(state) < 0.5 ? -1 : 1) * randRange(state, 0.25, 0.9);
        pen.aimY = randRange(state, 0.18, 0.78);
        pen.power = randRange(state, 0.55, 0.88);
        launchPenaltyKick(state, pen);
      }
    } else if (pen.phaseTimer >= 1.0) {
      pen.aimX = (nextRand(state) < 0.5 ? -1 : 1) * randRange(state, 0.2, 0.9);
      pen.aimY = randRange(state, 0.15, 0.8);
      pen.power = randRange(state, 0.55, 0.88);
      pen.keeperDive = Math.floor(nextRand(state) * 3 - 1) as -1 | 0 | 1;
      launchPenaltyKick(state, pen);
    }
  } else if (pen.phase === 'shooting') {
    const res = stepBallPhysics(state.ball, dt, state.settings.weather, false);
    if (res.postHit) {
      pen.lastResult = 'post';
      pushAudio(state, 'post-hit', 1.0);
    }
    if (pen.phaseTimer >= 0.75 || state.ball.pos.x > PITCH.HALF_LENGTH + 0.1) {
      const scored =
        state.ball.pos.x >= PITCH.HALF_LENGTH - 0.1 &&
        Math.abs(state.ball.pos.z) < PITCH.GOAL_HALF_WIDTH - 0.15 &&
        state.ball.pos.y < PITCH.GOAL_HEIGHT - 0.15 &&
        pen.lastResult !== 'saved' &&
        // off the post and in still counts
        (pen.lastResult !== 'post' || state.ball.pos.x > PITCH.HALF_LENGTH + 0.1);

      if (scored) {
        pen.lastResult = 'goal';
        if (pen.turn === 'home') pen.homeScore += 1;
        else pen.awayScore += 1;
        state.ball.netRipple = 1.0;
        pushAudio(state, 'goal-roar', 0.95);
        pushAudio(state, 'net-swish', 0.85);
      } else if (!pen.lastResult) {
        // Check keeper dive match
        const keeperZ = pen.keeperDive * 1.95;
        if (Math.abs(state.ball.pos.z - keeperZ) < 1.3 && Math.abs(state.ball.pos.z) < PITCH.GOAL_HALF_WIDTH && state.ball.pos.y < PITCH.GOAL_HEIGHT) {
          pen.lastResult = 'saved';
          pushAudio(state, 'save', 0.95);
        } else if (Math.abs(state.ball.pos.z) >= PITCH.GOAL_HALF_WIDTH - 0.1 || state.ball.pos.y >= PITCH.GOAL_HEIGHT - 0.1) {
          pen.lastResult = 'wide';
          pushAudio(state, 'crowd-ooh', 0.85);
        } else {
          pen.lastResult = 'goal';
          if (pen.turn === 'home') pen.homeScore += 1;
          else pen.awayScore += 1;
          pushAudio(state, 'goal-roar', 0.95);
        }
      }

      const teamData = getTeamData(state, pen.turn);
      const taker = shootoutTaker(state, pen) || { id: '', data: { name: teamData.shortName } };
      pen.kicks.push({
        team: pen.turn,
        playerId: taker.id,
        playerName: taker.data.name,
        scored: pen.lastResult === 'goal',
        round: pen.round,
      });

      pen.phase = 'result';
      pen.phaseTimer = 0;
    }
  } else if (pen.phase === 'result') {
    if (pen.phaseTimer >= 1.15) {
      const winner = checkShootoutWinner(pen);
      if (winner) {
        pen.winner = winner;
        pen.phase = 'done';
        state.winner = winner;
        finalizeMatch(state);
        return;
      }
      // Advance turn
      if (pen.turn === 'home') {
        pen.turn = 'away';
      } else {
        pen.turn = 'home';
        pen.round += 1;
      }
      pen.lastResult = null;
      pen.phase = 'aiming';
      pen.phaseTimer = 0;
      state.ball.pos = { x: PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST, y: PITCH.BALL_RADIUS, z: 0 };
      state.ball.vel = { x: 0, y: 0, z: 0 };
      state.ball.spin = { x: 0, y: 0, z: 0 };
      positionShootoutPlayers(state);
    }
  }
}

export function launchPenaltyKick(state: MatchState, pen: PenaltyShootoutState): void {
  const targetZ = pen.aimX * (PITCH.GOAL_HALF_WIDTH + 0.55);
  const targetY = pen.aimY * (PITCH.GOAL_HEIGHT + 0.35);
  const speed = 22 + pen.power * 13;
  const dist = PITCH.PENALTY_SPOT_DIST;
  const t = dist / speed;
  const vy = (targetY + 0.5 * PHYSICS.GRAVITY * t * t) / Math.max(0.18, t);

  state.ball.pos = { x: PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST, y: PITCH.BALL_RADIUS, z: 0 };
  state.ball.vel = { x: speed, y: clamp(vy, 0.5, 11.5), z: targetZ / Math.max(0.2, t) };
  state.ball.spin = { x: 0, y: 0, z: 0 };
  pen.phase = 'shooting';
  pen.phaseTimer = 0;

  // Immediate dive save pre-check
  const keeperZ = pen.keeperDive * 1.95;
  const onTarget = Math.abs(targetZ) < PITCH.GOAL_HALF_WIDTH - 0.12 && targetY < PITCH.GOAL_HEIGHT - 0.12;
  if (onTarget && Math.abs(targetZ - keeperZ) < 1.15 && (pen.power < 0.88 || nextRand(state) < 0.45)) {
    pen.lastResult = 'saved';
  }
  pushAudio(state, 'kick', 0.9);
}

export function checkShootoutWinner(pen: PenaltyShootoutState): 'home' | 'away' | null {
  const homeTaken = pen.kicks.filter((k) => k.team === 'home').length;
  const awayTaken = pen.kicks.filter((k) => k.team === 'away').length;

  if (homeTaken <= 5 && awayTaken <= 5) {
    const homeRem = 5 - homeTaken;
    const awayRem = 5 - awayTaken;
    if (pen.homeScore > pen.awayScore + awayRem) return 'home';
    if (pen.awayScore > pen.homeScore + homeRem) return 'away';
    if (homeTaken === 5 && awayTaken === 5 && pen.homeScore !== pen.awayScore) {
      return pen.homeScore > pen.awayScore ? 'home' : 'away';
    }
    return null;
  }
  // Sudden death: only conclude after both teams have taken equal kicks
  if (homeTaken === awayTaken && pen.homeScore !== pen.awayScore) {
    return pen.homeScore > pen.awayScore ? 'home' : 'away';
  }
  return null;
}

export function finalizeMatch(state: MatchState): void {
  state.phase = 'fulltime';
  if (state.penaltyShootout?.winner) {
    state.winner = state.penaltyShootout.winner;
  } else if (state.homeScore > state.awayScore) {
    state.winner = 'home';
  } else if (state.awayScore > state.homeScore) {
    state.winner = 'away';
  } else {
    state.winner = 'draw';
  }

  // Pick Man of the Match
  const sorted = [...state.players].sort((a, b) => b.stats.rating - a.stats.rating);
  state.motmPlayerId = sorted[0]?.id || null;

  const pens = state.penaltyShootout?.winner ? state.penaltyShootout : null;
  const penText = pens ? ` (${pens.homeScore} – ${pens.awayScore} pens)` : '';
  showBanner(
    state,
    'FULL TIME',
    `${state.homeTeam.shortName} ${state.homeScore} – ${state.awayScore} ${state.awayTeam.shortName}${penText}`,
    5.0,
  );
  pushAudio(state, 'whistle-long', 1.0);
  pushCommentary(state, `Full time! Final score: ${state.homeTeam.name} ${state.homeScore} - ${state.awayScore} ${state.awayTeam.name}${penText}.`, 'info');
}

export function skipReplay(state: MatchState): void {
  if (state.phase !== 'replay') return;
  const resume = state.replayResume;
  state.replayResume = null;
  state.phase = state.replayReturnPhase;
  if (resume) {
    // a replay watched from the pause menu: carry on exactly where play stopped
    state.setPiece = resume.setPiece;
    state.penaltyShootout = resume.penaltyShootout;
    Object.assign(state.ball, resume.ball); // keep the same ball object (others may hold a reference)
    state.phaseTimer = resume.phaseTimer;
  } else if (state.replayReturnPhase === 'kickoff') {
    // the post-goal replay leads into the conceding team's kickoff
    setupKickoff(state, concedingTeamOfLastGoal(state));
  }
}

/**
 * Start an instant replay of the buffered footage. Started from the goal celebration (the automatic
 * goal replay) it ends in a fresh kickoff for the conceding team. Started from any other phase (e.g. the
 * pause menu, with or without a returnPhase) it saves the current phase and any pending set piece,
 * kickoff or shootout, and restores them unchanged when the replay ends or is skipped.
 */
export function startInstantReplay(state: MatchState, returnPhase?: MatchPhase): void {
  if (state.replayBuffer.length < 10) return;
  if (state.phase === 'replay') return;
  if (state.phase === 'goal') {
    state.replayReturnPhase = 'kickoff';
    state.replayResume = null;
  } else {
    void returnPhase; // the phase to go back to is always the current one
    state.replayReturnPhase = state.phase;
    state.replayResume = {
      setPiece: state.setPiece ? { ...state.setPiece, pos: { ...state.setPiece.pos } } : null,
      penaltyShootout: state.penaltyShootout
        ? { ...state.penaltyShootout, kicks: state.penaltyShootout.kicks.map((k) => ({ ...k })) }
        : null,
      ball: {
        ...state.ball,
        pos: { ...state.ball.pos },
        vel: { ...state.ball.vel },
        spin: { ...state.ball.spin },
        netRipplePoint: { ...state.ball.netRipplePoint },
        offsideSnapshot: { ...state.ball.offsideSnapshot },
      },
      phaseTimer: state.phaseTimer,
    };
  }
  state.replayPlaybackIndex = Math.max(0, state.replayBuffer.length - 135);
  state.replayFrameTimer = 0;
  state.phase = 'replay';
}

export function substitutePlayer(state: MatchState, side: 'home' | 'away', outPlayerId: string, inBenchPlayerId: string): { ok: boolean; reason?: string } {
  const subsUsed = side === 'home' ? state.homeSubsUsed : state.awaySubsUsed;
  if (subsUsed >= MAX_SUBS) return { ok: false, reason: `All ${MAX_SUBS} substitutions already used.` };

  const outPlayer = state.players.find((p) => p.team === side && p.id === outPlayerId);
  if (!outPlayer || outPlayer.subbedOut) return { ok: false, reason: 'Selected player is not on the pitch.' };
  if (outPlayer.redCarded) return { ok: false, reason: 'Cannot substitute a red-carded player.' };

  const bench = side === 'home' ? state.homeBench : state.awayBench;
  const benchIdx = bench.findIndex((b) => b.id === inBenchPlayerId);
  if (benchIdx < 0) return { ok: false, reason: 'Selected substitute is not available on the bench.' };

  const inData = bench.splice(benchIdx, 1)[0];
  // a reserve keeper brought on when the team has no keeper left (e.g. after a GK red card) goes in goal
  const teamHasKeeper = state.players.some((p) => p.team === side && !p.subbedOut && !p.redCarded && p.assignedPosition === 'GK');
  const fillsEmptyGoal = !teamHasKeeper && inData.position === 'GK';
  outPlayer.subbedOut = true;
  if (state.ball.ownerId === outPlayer.id) releaseBall(state, outPlayer);

  const subState: PlayerState = {
    id: `${side}_${inData.id}`,
    team: side,
    data: inData,
    slotIndex: fillsEmptyGoal ? 0 : outPlayer.slotIndex,
    assignedPosition: fillsEmptyGoal ? 'GK' : outPlayer.assignedPosition,
    pos: { ...outPlayer.pos },
    vel: { x: 0, y: 0, z: 0 },
    facing: outPlayer.facing,
    stamina: 100,
    isSprinting: false,
    isControlled: outPlayer.isControlled,
    hasBall: false,
    yellowCards: 0,
    redCarded: false,
    subbedOut: false,
    action: 'idle',
    actionTimer: 0,
    stunTimer: 0,
    kickCooldown: 0,
    tackleCooldown: 0,
    aiDecisionTimer: 0.2,
    animPhase: 0,
    stats: emptyPlayerStats(),
  };

  state.players.push(subState);
  // the substitute takes over a set piece the outgoing player was lined up to take
  if (state.setPiece && state.setPiece.takerId === outPlayer.id) state.setPiece.takerId = subState.id;
  if (outPlayer.isControlled) {
    outPlayer.isControlled = false;
    setControlledPlayer(state, subState.id);
  }
  if (side === 'home') state.homeSubsUsed += 1;
  else state.awaySubsUsed += 1;

  pushEvent(state, {
    minute: state.matchMinute,
    period: state.period,
    team: side,
    playerId: subState.id,
    playerName: inData.name,
    type: 'sub',
    detail: `ON for ${outPlayer.data.name}`,
  });
  pushCommentary(state, `Substitution for ${getTeamData(state, side).name}: ${inData.name} replaces ${outPlayer.data.name}.`, 'info');
  return { ok: true };
}

export function updateTeamTacticsInMatch(state: MatchState, side: 'home' | 'away', tactics: TeamTactics): void {
  if (side === 'home') state.homeTactics = { ...tactics };
  else state.awayTactics = { ...tactics };
  const slots = FORMATIONS[tactics.formation].slots;
  for (const p of activePlayers(state, side)) {
    p.assignedPosition = slots[clamp(p.slotIndex, 0, 10)].position;
  }
}

export function stepMatch(state: MatchState, rawDt: number, input: ControlInput = createEmptyInput()): void {
  const dt = Number.isFinite(rawDt) ? Math.min(Math.max(rawDt, 0), 0.05) : 0;
  if (dt <= 0) return;

  state.tickCount += 1;
  if (state.bannerTimer > 0) {
    state.bannerTimer = Math.max(0, state.bannerTimer - dt);
    if (state.bannerTimer === 0) {
      state.bannerText = null;
      state.bannerSubtext = null;
    }
  }

  if (state.phase === 'fulltime' || state.phase === 'halftime' || state.phase === 'extra-time-break' || state.phase === 'pre-match') {
    return;
  }

  if (state.phase === 'penalty-shootout') {
    stepPenaltyShootout(state, dt, input);
    return;
  }

  if (state.phase === 'replay') {
    if (input.shootJustReleased || input.passJustPressed) {
      skipReplay(state);
      return;
    }
    state.replayFrameTimer += dt;
    if (state.replayFrameTimer >= 0.045) { // slow-motion replay
      state.replayFrameTimer = 0;
      state.replayPlaybackIndex += 1;
      if (state.replayPlaybackIndex >= state.replayBuffer.length - 1) {
        skipReplay(state);
      }
    }
    return;
  }

  // Record replay frame every 2 ticks (~30Hz)
  if (state.phase === 'live' && state.tickCount % 2 === 0) {
    recordReplayFrame(state);
  }

  // Advance match clock during live play (scaled to halfLengthMinutes)
  const realHalfSeconds = Math.max(20, state.settings.halfLengthMinutes * 60);
  const timeScale = (45 * 60) / realHalfSeconds;

  if (state.phase === 'live') {
    state.clockSeconds += dt * timeScale;
    state.matchMinute = Math.floor(state.clockSeconds / 60);

    // Possession tracking
    const owner = findPlayer(state, state.ball.ownerId);
    const possTeam = owner?.team || state.ball.lastTouchTeam || 'home';
    state.stats[possTeam].possessionTime += dt;

    // Check period end
    if (state.clockSeconds >= getPeriodEndSeconds(state)) {
      advancePeriodOrEnd(state);
      return;
    }
  }

  if (state.phase === 'goal') {
    state.phaseTimer -= dt;
    stepBallPhysics(state.ball, dt, state.settings.weather, false);
    for (const p of activePlayers(state)) {
      p.animPhase += dt * 7;
    }
    if (state.phaseTimer <= 0) {
      // Auto-trigger goal instant replay if enough buffer exists
      if (state.replayBuffer.length > 35 && state.settings.controlSide !== 'spectate') {
        startInstantReplay(state, 'kickoff');
      } else {
        setupKickoff(state, concedingTeamOfLastGoal(state));
      }
    }
    return;
  }

  if (state.phase === 'kickoff' || state.phase === 'set-piece') {
    const sp = state.setPiece;
    if (sp) {
      const isHumanTurn = state.settings.controlSide === sp.team;
      executeSetPiece(state, input, isHumanTurn, dt);
    } else {
      state.phase = 'live';
    }
    return;
  }

  // === LIVE PLAY ===
  // Manual player switching
  if (input.switchPlayerJustPressed && state.settings.controlSide !== 'spectate') {
    const owner = findPlayer(state, state.ball.ownerId);
    if (!owner || owner.team !== state.settings.controlSide) {
      selectBestControlledPlayer(state, true);
    }
  }
  // Ensure we always control a valid player if user is playing
  if (state.settings.controlSide !== 'spectate') {
    const ctrl = findPlayer(state, state.controlledPlayerId);
    // (the user only drives the keeper while he has the ball; afterwards control returns to an outfielder)
    if (!ctrl || ctrl.redCarded || ctrl.subbedOut || (ctrl.assignedPosition === 'GK' && state.ball.ownerId !== ctrl.id)) {
      selectBestControlledPlayer(state);
    }
  }

  // Step all active players
  for (const p of activePlayers(state)) {
    if (p.kickCooldown > 0) p.kickCooldown = Math.max(0, p.kickCooldown - dt);
    if (p.tackleCooldown > 0) p.tackleCooldown = Math.max(0, p.tackleCooldown - dt);
    if (p.actionTimer > 0) {
      p.actionTimer = Math.max(0, p.actionTimer - dt);
      if (p.actionTimer === 0 && p.action !== 'idle' && p.action !== 'run' && p.action !== 'sprint') {
        p.action = 'idle';
      }
    }

    if (p.stunTimer > 0) {
      p.stunTimer = Math.max(0, p.stunTimer - dt);
      p.vel.x *= Math.pow(0.08, dt);
      p.vel.z *= Math.pow(0.08, dt);
    } else if (p.assignedPosition === 'GK' && !p.isControlled) {
      updateGoalkeeper(state, p, dt);
    } else if (p.isControlled && state.settings.controlSide === p.team) {
      updateHumanPlayer(state, p, input, dt);
    } else {
      updateOutfieldAI(state, p, dt);
    }

    // Integrate player position
    const prevX = p.pos.x;
    const prevZ = p.pos.z;
    p.pos.x = clamp(p.pos.x + p.vel.x * dt, -PITCH.HALF_LENGTH - 1.5, PITCH.HALF_LENGTH + 1.5);
    p.pos.z = clamp(p.pos.z + p.vel.z * dt, -PITCH.HALF_WIDTH - 1.5, PITCH.HALF_WIDTH + 1.5);
    const moved = Math.hypot(p.pos.x - prevX, p.pos.z - prevZ);
    p.stats.distance += moved;

    // Stamina drain / recovery
    if (p.isSprinting && moved > 0.05) {
      p.stamina = Math.max(4, p.stamina - dt * 2.2);
    } else if (moved < 0.08) {
      p.stamina = Math.min(100, p.stamina + dt * 1.1);
    } else {
      p.stamina = Math.max(4, p.stamina - dt * 0.25);
    }

    p.animPhase += dt * (2.5 + Math.hypot(p.vel.x, p.vel.z) * 1.5);

    // a foul just stopped play: the rest of this tick must not run live play on top of the set piece
    if (state.phase !== 'live') break;
  }
  if (state.phase !== 'live') return;

  resolvePlayerCollisions(state);

  // Stick ball slightly ahead of carrier while dribbling
  const carrier = findPlayer(state, state.ball.ownerId);
  if (carrier) {
    if (carrier.redCarded || carrier.subbedOut) {
      releaseBall(state, carrier);
    } else {
      const dribbleDist = 0.62 + (Math.sin(carrier.animPhase) * 0.08);
      state.ball.pos.x = carrier.pos.x + Math.cos(carrier.facing) * dribbleDist;
      state.ball.pos.z = carrier.pos.z + Math.sin(carrier.facing) * dribbleDist;
      state.ball.pos.y = PITCH.BALL_RADIUS;
      state.ball.vel.x = carrier.vel.x;
      state.ball.vel.y = 0;
      state.ball.vel.z = carrier.vel.z;

      // Carrier stepping out of bounds triggers set piece!
      if (Math.abs(state.ball.pos.z) > PITCH.HALF_WIDTH + 0.3) {
        handleOutOfBounds(state, 'touchline');
        return;
      }
      if (Math.abs(state.ball.pos.x) > PITCH.HALF_LENGTH + 0.3) {
        if (Math.abs(state.ball.pos.z) < PITCH.GOAL_HALF_WIDTH - 0.15) {
          handleGoalScored(state, state.ball.pos.x > 0 ? 'right' : 'left');
          return;
        }
        handleOutOfBounds(state, state.ball.pos.x > 0 ? 'goal-line-right' : 'goal-line-left');
        return;
      }
    }
  } else {
    const res = stepBallPhysics(state.ball, dt, state.settings.weather, true);
    if (res.postHit) {
      const lastTeam = state.ball.lastTouchTeam || 'home';
      state.stats[lastTeam].postHits += 1;
      pushAudio(state, 'post-hit', 1.0);
      pushAudio(state, 'crowd-ooh', 0.9);
      pushCommentary(state, 'OFF THE WOODWORK! So close!', 'exciting');
      pushEvent(state, {
        minute: state.matchMinute,
        period: state.period,
        team: lastTeam,
        playerId: state.ball.lastTouchPlayerId || '',
        playerName: findPlayer(state, state.ball.lastTouchPlayerId)?.data.name || 'Shot',
        type: 'post',
      });
    }
    if (res.goalSide) {
      handleGoalScored(state, res.goalSide);
      return;
    }
    if (res.outType !== 'none') {
      handleOutOfBounds(state, res.outType);
      return;
    }
    handleBallPickup(state);
  }
}

export function buildMatchSummary(state: MatchState): MatchResultSummary {
  const scorers = state.events
    .filter((e) => e.type === 'goal' || e.type === 'own-goal' || e.type === 'penalty-goal')
    .map((e) => ({
      team: e.team, // the team credited with the goal
      // squad player id (as in playerRatings and simulateFullMatchFast), not the match-state id
      playerId: findPlayer(state, e.playerId)?.data.id ?? e.playerId,
      playerName: e.playerName,
      minute: e.minute,
      ...(e.type === 'own-goal' ? { ownGoal: true } : {}),
    }));

  const ratings = state.players
    .map((p) => ({
      playerId: p.data.id,
      team: p.team,
      name: p.data.name,
      rating: Math.round(p.stats.rating * 10) / 10,
      goals: p.stats.goals,
      assists: p.stats.assists,
      saves: p.stats.saves,
    }))
    .sort((a, b) => b.rating - a.rating);

  const motm = ratings[0] || { playerId: '', name: 'MVP', rating: 7.5 };

  const homeFitnessDelta: Record<string, number> = {};
  for (const p of state.players.filter((pl) => pl.team === 'home')) {
    homeFitnessDelta[p.data.id] = Math.round(p.stamina - 100);
  }

  return {
    homeTeamId: state.homeTeam.id,
    awayTeamId: state.awayTeam.id,
    homeScore: state.homeScore,
    awayScore: state.awayScore,
    homePenScore: state.penaltyShootout?.homeScore,
    awayPenScore: state.penaltyShootout?.awayScore,
    winner: state.winner || (state.homeScore > state.awayScore ? 'home' : state.awayScore > state.homeScore ? 'away' : 'draw'),
    scorers,
    stats: {
      home: { ...state.stats.home, xg: Math.round(state.stats.home.xg * 100) / 100 },
      away: { ...state.stats.away, xg: Math.round(state.stats.away.xg * 100) / 100 },
    },
    motmPlayerId: motm.playerId,
    motmName: motm.name,
    motmRating: motm.rating,
    playerRatings: ratings,
    homeFitnessDelta,
  };
}

export function simulateFullMatchFast(
  homeTeam: TeamData,
  awayTeam: TeamData,
  allowDraw = true,
  seed = Math.floor(Math.random() * 1e9),
): MatchResultSummary {
  let s = seed >>> 0 || 9876543;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };

  const homeAdvantage = 2.0;
  const diff = (homeTeam.ovr + homeAdvantage - awayTeam.ovr) / 9;
  const homeLambda = clamp(1.38 + diff * 0.65, 0.35, 3.6);
  const awayLambda = clamp(1.18 - diff * 0.55, 0.25, 3.2);

  const poisson = (lambda: number) => {
    const L = Math.exp(-lambda);
    let k = 0;
    let p = 1;
    do {
      k++;
      p *= rand();
    } while (p > L && k < 10);
    return k - 1;
  };

  const homeScore = poisson(homeLambda);
  const awayScore = poisson(awayLambda);
  let homePenScore: number | undefined;
  let awayPenScore: number | undefined;
  let winner: 'home' | 'away' | 'draw' = homeScore > awayScore ? 'home' : awayScore > homeScore ? 'away' : 'draw';

  if (winner === 'draw' && !allowDraw) {
    // Simulate kick by kick (home first) so the score is one a real best-of-5 / sudden-death shootout can end on
    let h = 0;
    let a = 0;
    let hk = 0;
    let ak = 0;
    const decided = () =>
      hk <= 5 && ak <= 5
        ? h > a + (5 - ak) || a > h + (5 - hk) || (hk === 5 && ak === 5 && h !== a)
        : hk === ak && h !== a;
    while (!decided() && hk < 30) {
      if (hk === ak) {
        if (rand() < 0.75) h++;
        hk++;
      } else {
        if (rand() < 0.75) a++;
        ak++;
      }
    }
    if (h === a) h++; // safety net, practically unreachable
    homePenScore = h;
    awayPenScore = a;
    winner = h > a ? 'home' : 'away';
  }

  // goals come from the actual starting XI (squad order kept, so default squads give the same picks)
  const startingXI = (team: TeamData): PlayerData[] => {
    const ids = new Set(team.startingIds);
    const xi = team.players.filter((p) => ids.has(p.id));
    return xi.length ? xi : team.players.slice(0, 11);
  };
  const fallbackPlayer = (team: TeamData): PlayerData => {
    const xi = startingXI(team);
    return xi[9] || xi[xi.length - 1] || team.players[0];
  };
  const pickScorer = (team: TeamData) => {
    const pool = startingXI(team).filter((p) => p.position !== 'GK');
    const weighted = pool.flatMap((p) => Array(p.position === 'FWD' ? 4 : p.position === 'MID' ? 2 : 1).fill(p));
    return weighted[Math.floor(rand() * weighted.length)] || fallbackPlayer(team);
  };

  const scorers: MatchResultSummary['scorers'] = [];
  for (let i = 0; i < homeScore; i++) {
    const p = pickScorer(homeTeam);
    scorers.push({ team: 'home', playerId: p.id, playerName: p.name, minute: 4 + Math.floor(rand() * 86) });
  }
  for (let i = 0; i < awayScore; i++) {
    const p = pickScorer(awayTeam);
    scorers.push({ team: 'away', playerId: p.id, playerName: p.name, minute: 4 + Math.floor(rand() * 86) });
  }
  scorers.sort((a, b) => a.minute - b.minute);

  const homePoss = clamp(50 + diff * 12 + (rand() - 0.5) * 14, 30, 72);
  const homeShots = Math.max(homeScore + 2, Math.round(homeLambda * 6.5 + rand() * 5));
  const awayShots = Math.max(awayScore + 2, Math.round(awayLambda * 6.5 + rand() * 5));
  const homePass = Math.round(280 + homePoss * 3.8);
  const awayPass = Math.round(280 + (100 - homePoss) * 3.8);

  const homeStats: TeamMatchStats = {
    possessionTime: homePoss,
    shots: homeShots,
    shotsOnTarget: Math.max(homeScore, Math.round(homeShots * 0.42)),
    xg: Math.round((homeLambda * 0.9 + rand() * 0.6) * 100) / 100,
    passesAttempted: homePass,
    passesCompleted: Math.round(homePass * clamp(0.76 + homeTeam.midfield / 600, 0.72, 0.92)),
    tackles: 10 + Math.floor(rand() * 12),
    fouls: 6 + Math.floor(rand() * 10),
    corners: 2 + Math.floor(rand() * 7),
    offsides: Math.floor(rand() * 4),
    yellowCards: Math.floor(rand() * 3),
    redCards: rand() < 0.06 ? 1 : 0,
    saves: Math.max(0, Math.round(awayShots * 0.42) - awayScore),
    postHits: rand() < 0.35 ? 1 : 0,
  };
  const awayStats: TeamMatchStats = {
    possessionTime: 100 - homePoss,
    shots: awayShots,
    shotsOnTarget: Math.max(awayScore, Math.round(awayShots * 0.42)),
    xg: Math.round((awayLambda * 0.9 + rand() * 0.6) * 100) / 100,
    passesAttempted: awayPass,
    passesCompleted: Math.round(awayPass * clamp(0.76 + awayTeam.midfield / 600, 0.72, 0.92)),
    tackles: 10 + Math.floor(rand() * 12),
    fouls: 6 + Math.floor(rand() * 10),
    corners: 2 + Math.floor(rand() * 7),
    offsides: Math.floor(rand() * 4),
    yellowCards: Math.floor(rand() * 3),
    redCards: rand() < 0.06 ? 1 : 0,
    saves: Math.max(0, Math.round(homeShots * 0.42) - homeScore),
    postHits: rand() < 0.35 ? 1 : 0,
  };

  const motmSource = winner === 'away' ? awayTeam : homeTeam;
  const motmFallback = fallbackPlayer(motmSource);
  const motmPlayer = scorers.find((sc) => sc.team === (winner === 'away' ? 'away' : 'home')) || {
    playerId: motmFallback.id,
    playerName: motmFallback.name,
  };

  return {
    homeTeamId: homeTeam.id,
    awayTeamId: awayTeam.id,
    homeScore,
    awayScore,
    homePenScore,
    awayPenScore,
    winner,
    scorers,
    stats: { home: homeStats, away: awayStats },
    motmPlayerId: motmPlayer.playerId,
    motmName: motmPlayer.playerName,
    motmRating: Math.round((7.8 + rand() * 1.6) * 10) / 10,
    playerRatings: [],
  };
}
