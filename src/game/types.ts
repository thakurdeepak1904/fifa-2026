export type Position = 'GK' | 'DEF' | 'MID' | 'FWD';
export type SubPosition = 'GK' | 'CB' | 'LB' | 'RB' | 'CDM' | 'CM' | 'CAM' | 'LW' | 'RW' | 'ST';
export type FormationId = '4-3-3' | '4-4-2' | '4-2-3-1' | '3-5-2' | '5-3-2' | '4-1-2-1-2';
export type Difficulty = 'amateur' | 'semi-pro' | 'professional' | 'world-class' | 'legendary';
export type TimeOfDay = 'day' | 'dusk' | 'night';
export type Weather = 'clear' | 'rain' | 'snow';
export type CameraMode = 'tele' | 'dynamic' | 'pro' | 'tactical';
export type DefensiveStyle = 'low-block' | 'balanced' | 'high-press';
export type AttackingStyle = 'possession' | 'balanced' | 'counter' | 'wing-play';
export type AssistLevel = 'assisted' | 'semi' | 'manual';
export type GraphicsQuality = 'low' | 'medium' | 'high';
export type ControlScheme = 'wasd' | 'arrows';

export interface PlayerAttributes {
  pace: number;
  shooting: number;
  passing: number;
  dribbling: number;
  defending: number;
  physical: number;
  gkReflex?: number;
  gkDiving?: number;
  gkHandling?: number;
}

export interface PlayerData {
  id: string;
  name: string;
  shirtNumber: number;
  position: Position;
  subPosition: SubPosition;
  age: number;
  nationality: string;
  ovr: number;
  potential: number;
  value: number; // in millions EUR
  wage: number; // weekly thousands EUR
  preferredFoot: 'L' | 'R';
  weakFoot: number; // 1-5
  skillMoves: number; // 1-5
  attributes: PlayerAttributes;
  fitness: number; // 0-100 career persistent stamina
  morale: number; // 0-100
  isYouth?: boolean;
}

export interface KitColors {
  primary: string;
  secondary: string;
  shorts: string;
  socks: string;
  gkPrimary: string;
  gkSecondary: string;
  numberColor: string;
}

export interface TeamTactics {
  formation: FormationId;
  defensiveStyle: DefensiveStyle;
  attackingStyle: AttackingStyle;
  pressing: number; // 0-100
  lineHeight: number; // 0-100
  width: number; // 0-100
}

export interface TeamData {
  id: string;
  name: string;
  shortName: string; // 3-letter broadcast code
  category: 'national' | 'club';
  region: string;
  ovr: number;
  attack: number;
  midfield: number;
  defense: number;
  budget: number; // millions EUR
  homeKit: KitColors;
  awayKit: KitColors;
  defaultFormation: FormationId;
  defaultTactics: TeamTactics;
  players: PlayerData[]; // 18 players (first 11 starting XI, remaining 7 bench)
  startingIds: string[];
  benchIds: string[];
  captainId: string;
  penaltyTakerId: string;
  freeKickTakerId: string;
  cornerTakerId: string;
}

export interface StadiumData {
  id: string;
  name: string;
  city: string;
  country: string;
  capacity: number;
  roofStyle: 'open' | 'canopy' | 'dome';
  turfPrimary: string;
  turfSecondary: string;
  seatPrimary: string;
  seatSecondary: string;
  ribbonColor: string;
  accentColor: string;
}

export interface FormationSlot {
  slotIndex: number;
  position: Position;
  subPosition: SubPosition;
  x: number; // normalized -1 (own goal) to +1 (attacking goal)
  z: number; // normalized -1 (left wing) to +1 (right wing)
}

export interface MatchSettings {
  difficulty: Difficulty;
  halfLengthMinutes: number; // real minutes per half (1, 2, 3, 4, 6)
  timeOfDay: TimeOfDay;
  weather: Weather;
  stadiumId: string;
  camera: CameraMode;
  extraTime: boolean;
  penalties: boolean;
  controlSide: 'home' | 'away' | 'spectate';
  /** Pass/shot assist for the human player. Missing means 'assisted'. */
  assistLevel?: AssistLevel;
}

export type MatchPhase =
  | 'pre-match'
  | 'kickoff'
  | 'live'
  | 'set-piece'
  | 'goal'
  | 'replay'
  | 'halftime'
  | 'extra-time-break'
  | 'penalty-shootout'
  | 'fulltime';

export type SetPieceType = 'kickoff' | 'throw-in' | 'goal-kick' | 'corner' | 'free-kick' | 'penalty';

export interface Vec3 {
  x: number;
  y: number;
  z: number;
}

export interface BallState {
  pos: Vec3;
  vel: Vec3;
  spin: Vec3; // angular velocity rad/s (wy = side curl, wx = topspin/dip)
  ownerId: string | null;
  lastTouchTeam: 'home' | 'away' | null;
  lastTouchPlayerId: string | null;
  lastPasserTeam: 'home' | 'away' | null;
  lastPasserId: string | null;
  lastPassTime: number;
  offsideSnapshot: Record<string, boolean>; // playerId -> was in offside position when pass kicked
  inGoal: 'home' | 'away' | null; // which team's goal net it is inside
  netRipple: number;
  netRipplePoint: Vec3;
  outOfBoundsCooldown: number;
  postHitCooldown: number;
  /** The keeper has already had his (single) save attempt at the current shot/kick. */
  saveRolled?: boolean;
  /** undefined = the current loose ball does not come from a shot; otherwise whether that shot was counted on target. */
  lastShotOnTarget?: boolean;
}

export interface PlayerMatchStats {
  goals: number;
  assists: number;
  shots: number;
  shotsOnTarget: number;
  passesAttempted: number;
  passesCompleted: number;
  tackles: number;
  tacklesWon: number;
  fouls: number;
  yellowCards: number;
  redCards: number;
  saves: number;
  distance: number; // metres
  rating: number; // 4.0 - 10.0
}

export interface PlayerState {
  id: string;
  team: 'home' | 'away';
  data: PlayerData;
  slotIndex: number;
  assignedPosition: Position;
  pos: Vec3;
  vel: Vec3;
  facing: number; // radians, 0 = +X
  stamina: number; // 0-100
  isSprinting: boolean;
  isControlled: boolean;
  hasBall: boolean;
  yellowCards: number;
  redCarded: boolean;
  subbedOut: boolean;
  action:
    | 'idle'
    | 'run'
    | 'sprint'
    | 'kick'
    | 'tackle'
    | 'slide'
    | 'gk-dive-left'
    | 'gk-dive-right'
    | 'gk-catch'
    | 'celebrate'
    | 'throw'
    | 'fall';
  actionTimer: number;
  stunTimer: number;
  kickCooldown: number;
  tackleCooldown: number;
  aiDecisionTimer: number;
  animPhase: number;
  stats: PlayerMatchStats;
}

export interface TeamMatchStats {
  possessionTime: number; // seconds
  shots: number;
  shotsOnTarget: number;
  xg: number;
  passesAttempted: number;
  passesCompleted: number;
  tackles: number;
  fouls: number;
  corners: number;
  offsides: number;
  yellowCards: number;
  redCards: number;
  saves: number;
  postHits: number;
}

export interface MatchEvent {
  id: string;
  minute: number;
  stoppageMinute?: number;
  period: 1 | 2 | 3 | 4 | 5; // 1=1H, 2=2H, 3=ET1, 4=ET2, 5=PEN
  team: 'home' | 'away';
  playerId: string;
  playerName: string;
  type: 'goal' | 'own-goal' | 'penalty-goal' | 'yellow' | 'red' | 'sub' | 'offside' | 'save' | 'post';
  detail?: string;
}

export interface SetPieceState {
  type: SetPieceType;
  team: 'home' | 'away';
  pos: Vec3;
  takerId: string;
  timer: number;
  aimAngle: number;
  power: number;
  executed: boolean;
}

export interface PenaltyKickRecord {
  team: 'home' | 'away';
  playerId: string;
  playerName: string;
  scored: boolean;
  round: number;
}

export interface PenaltyShootoutState {
  round: number;
  turn: 'home' | 'away';
  kicks: PenaltyKickRecord[];
  homeScore: number;
  awayScore: number;
  aimX: number; // -1 to 1 across goal width
  aimY: number; // 0 to 1 height
  power: number; // 0 to 1
  keeperDive: -1 | 0 | 1;
  phase: 'aiming' | 'charging' | 'shooting' | 'result' | 'done';
  phaseTimer: number;
  lastResult: 'goal' | 'saved' | 'post' | 'wide' | null;
  winner: 'home' | 'away' | null;
}

export interface ReplayFrame {
  time: number;
  ball: { x: number; y: number; z: number; spinX: number; spinY: number };
  players: Array<{
    id: string;
    x: number;
    y: number;
    z: number;
    facing: number;
    action: PlayerState['action'];
    animPhase: number;
    redCarded: boolean;
    subbedOut?: boolean;
  }>;
}

export interface AudioEvent {
  type:
    | 'kick'
    | 'pass'
    | 'whistle-short'
    | 'whistle-long'
    | 'whistle-goal'
    | 'goal-roar'
    | 'crowd-ooh'
    | 'post-hit'
    | 'net-swish'
    | 'tackle'
    | 'save'
    | 'card';
  intensity: number; // 0-1
}

export interface CommentaryLine {
  id: number;
  minute: number;
  text: string;
  tone: 'normal' | 'exciting' | 'goal' | 'card' | 'info';
}

export interface ControlInput {
  moveX: number; // -1..1 (world screen left/right -> pitch X or Z based on camera)
  moveZ: number; // -1..1 (up/down)
  sprint: boolean;
  pass: boolean;
  passJustPressed: boolean;
  shoot: boolean;
  shootJustReleased: boolean;
  shootHoldTime: number; // 0..1.2s
  throughBall: boolean;
  throughJustPressed: boolean;
  lob: boolean;
  lobJustPressed: boolean;
  switchPlayerJustPressed: boolean;
  finesse: boolean;
  chip: boolean;
  skillMoveJustPressed: boolean;
}

export interface MatchState {
  id: string;
  phase: MatchPhase;
  settings: MatchSettings;
  homeTeam: TeamData;
  awayTeam: TeamData;
  homeTactics: TeamTactics;
  awayTactics: TeamTactics;
  homeKit: KitColors;
  awayKit: KitColors;
  homeScore: number;
  awayScore: number;
  period: 1 | 2 | 3 | 4; // 1=1H, 2=2H, 3=ET1, 4=ET2
  clockSeconds: number; // match football seconds (0..2700 for 45m, up to 5400 + stoppage)
  matchMinute: number;
  stoppageMinutes: number;
  phaseTimer: number;
  homeAttackDir: 1 | -1; // +1 attacks +X, -1 attacks -X
  ball: BallState;
  players: PlayerState[];
  homeBench: PlayerData[];
  awayBench: PlayerData[];
  homeSubsUsed: number;
  awaySubsUsed: number;
  setPiece: SetPieceState | null;
  penaltyShootout: PenaltyShootoutState | null;
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  events: MatchEvent[];
  commentary: CommentaryLine[];
  audioQueue: AudioEvent[];
  controlledPlayerId: string | null;
  chargePower: number; // 0..1 UI gauge
  bannerText: string | null;
  bannerSubtext: string | null;
  bannerTimer: number;
  replayBuffer: ReplayFrame[];
  replayPlaybackIndex: number;
  replayReturnPhase: MatchPhase;
  replayFrameTimer: number;
  /** State saved by startInstantReplay (when not returning to a fresh kickoff) and restored when the replay ends. */
  replayResume?: {
    setPiece: SetPieceState | null;
    penaltyShootout: PenaltyShootoutState | null;
    ball: BallState;
    phaseTimer: number;
  } | null;
  rngState: number;
  tickCount: number;
  lastGoalScorerId: string | null;
  motmPlayerId: string | null;
  winner: 'home' | 'away' | 'draw' | null;
}

export interface MatchResultSummary {
  homeTeamId: string;
  awayTeamId: string;
  homeScore: number;
  awayScore: number;
  homePenScore?: number;
  awayPenScore?: number;
  winner: 'home' | 'away' | 'draw';
  scorers: Array<{ team: 'home' | 'away'; playerId: string; playerName: string; minute: number; ownGoal?: boolean }>;
  stats: { home: TeamMatchStats; away: TeamMatchStats };
  motmPlayerId: string;
  motmName: string;
  motmRating: number;
  playerRatings: Array<{ playerId: string; team: 'home' | 'away'; name: string; rating: number; goals: number; assists: number; saves: number }>;
  homeFitnessDelta?: Record<string, number>;
}

// Tournament (World Cup 2026)
export interface TournamentMatch {
  id: string;
  stage: 'group' | 'r16' | 'qf' | 'sf' | 'third' | 'final';
  groupName?: string;
  matchday: number;
  homeTeamId: string;
  awayTeamId: string;
  homeScore?: number;
  awayScore?: number;
  homePen?: number;
  awayPen?: number;
  played: boolean;
  winnerId?: string;
  scorers?: Array<{ team: 'home' | 'away'; playerId: string; playerName: string; minute: number; ownGoal?: boolean }>;
}

export interface GroupStandingRow {
  teamId: string;
  played: number;
  won: number;
  drawn: number;
  lost: number;
  gf: number;
  ga: number;
  gd: number;
  points: number;
}

export interface TournamentState {
  id: string;
  name: string;
  format: 16 | 32;
  userTeamId: string;
  teamIds: string[];
  groups: Record<string, string[]>;
  matches: TournamentMatch[];
  currentStage: 'group' | 'r16' | 'qf' | 'sf' | 'third' | 'final' | 'complete';
  championId: string | null;
  runnerUpId: string | null;
  thirdPlaceId: string | null;
  topScorers: Record<string, { playerId: string; name: string; teamId: string; goals: number }>;
  cleanSheets: Record<string, { teamId: string; count: number }>;
  createdAt: string;
}

// Career Mode
export interface CareerFixture {
  id: string;
  matchday: number;
  homeTeamId: string;
  awayTeamId: string;
  homeScore?: number;
  awayScore?: number;
  played: boolean;
}

export interface CareerInboxItem {
  id: string;
  date: string;
  from: string;
  subject: string;
  body: string;
  read: boolean;
  type: 'info' | 'transfer' | 'board' | 'training' | 'youth';
}

export interface CareerState {
  id: string;
  managerName: string;
  teamId: string;
  season: number;
  leagueTeamIds: string[];
  fixtures: CareerFixture[];
  currentMatchday: number;
  budget: number; // millions EUR
  managerRating: number; // 0-100
  objective: string;
  trainingEnergy: number; // resets weekly
  youthProspects: PlayerData[];
  inbox: CareerInboxItem[];
  transferHistory: Array<{ type: 'buy' | 'sell'; playerName: string; fee: number; fromTeam: string; toTeam: string; season: number }>;
  customTeams: Record<string, TeamData>; // mutated rosters
  topScorers: Record<string, { playerId: string; name: string; teamId: string; goals: number }>;
  trophies: string[];
  seasonComplete: boolean;
  /** True once the manager has picked the club's XI in the career Lineup tab; that lineup then wins over a Squad Builder one. */
  customLineup?: boolean;
}

// Skill Games
export type SkillGameType = 'practice' | 'shooting' | 'freekick' | 'rondo';
export interface SkillGameScores {
  shooting: number;
  freekick: number;
  rondo: number;
}

export interface GameSettings {
  masterVolume: number; // 0-100
  crowdVolume: number;
  sfxVolume: number;
  muted: boolean;
  defaultDifficulty: Difficulty;
  defaultHalfLength: number;
  defaultCamera: CameraMode;
  controlScheme: ControlScheme;
  assistLevel: AssistLevel;
  graphicsQuality: GraphicsQuality;
  showRadar: boolean;
  showControlsHint: boolean;
  showCommentary: boolean;
  colorblindSafeKits: boolean;
}

export interface SaveData {
  version: number;
  updatedAt: string;
  settings: GameSettings;
  tournament: TournamentState | null;
  career: CareerState | null;
  customTactics: Record<string, TeamTactics>;
  customSquads: Record<string, { startingIds: string[]; benchIds: string[]; captainId: string; penaltyTakerId: string; freeKickTakerId: string; cornerTakerId: string }>;
  skillHighScores: SkillGameScores;
  recentMatches: Array<{
    date: string;
    homeTeamId: string;
    awayTeamId: string;
    homeScore: number;
    awayScore: number;
    mode: string;
  }>;
}
