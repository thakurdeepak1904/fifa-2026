import { CareerFixture, CareerState, GroupStandingRow, MatchResultSummary, PlayerData, Position, SubPosition, TeamData } from '../game/types';
import { CLUB_TEAMS, cloneTeam, getTeamById } from '../data/teams';
import { simulateFullMatchFast } from '../game/engine';
import { isOwnGoal, normalizeScorerId } from './tournament';

/** Board target: the league position the objective asks for. */
function objectiveForOvr(ovr: number): string {
  return ovr >= 87 ? 'Win the Super League title' : ovr >= 84 ? 'Finish in the Top 3' : 'Finish in the Top 5';
}

/** Parses the target rank from the objective text (works for saves made before it was evaluated). */
function objectiveTargetRank(objective: string): number {
  if (/win/i.test(objective)) return 1;
  const m = objective.match(/top\s*(\d+)/i);
  return m ? Number(m[1]) : 5;
}

/** Lowest free shirt number from `pref` upwards (wrapping to 2 after 99). */
function freeShirt(team: TeamData, pref: number): number {
  const used = new Set(team.players.map((p) => p.shirtNumber));
  let n = pref;
  for (let guard = 0; guard < 100 && used.has(n); guard++) n = n >= 99 ? 2 : n + 1;
  return n;
}

/**
 * Removes a departing player from the lineup. The engine maps startingIds[i] to formation slot i,
 * so the other starters keep their slots and the free slot is filled by the best positional match on the bench.
 */
function removeFromLineup(team: TeamData, removed: PlayerData): void {
  const slot = team.startingIds.indexOf(removed.id);
  team.benchIds = team.benchIds.filter((id) => id !== removed.id);
  if (slot < 0) return;
  const bench = team.benchIds
    .map((id) => team.players.find((p) => p.id === id))
    .filter((p): p is PlayerData => !!p);
  const sub =
    bench.find((p) => p.subPosition === removed.subPosition) ||
    bench.find((p) => p.position === removed.position) ||
    bench.find((p) => (removed.position === 'GK') === (p.position === 'GK')) ||
    bench[0];
  if (sub) {
    team.startingIds[slot] = sub.id;
    team.benchIds = team.benchIds.filter((id) => id !== sub.id);
  } else {
    team.startingIds.splice(slot, 1);
  }
}

/** Reassigns captain / set-piece roles held by a player who left the club. */
function reassignRoles(team: TeamData, playerId: string): void {
  if (team.startingIds.length === 0) return;
  if (team.captainId === playerId) team.captainId = team.startingIds[0];
  if (team.penaltyTakerId === playerId) team.penaltyTakerId = team.startingIds[team.startingIds.length - 1];
  if (team.freeKickTakerId === playerId) team.freeKickTakerId = team.startingIds[0];
  if (team.cornerTakerId === playerId) team.cornerTakerId = team.startingIds[0];
}

function buildRoundRobinFixtures(teamIds: string[]): CareerFixture[] {
  const teams = [...teamIds];
  if (teams.length % 2 !== 0) teams.push('BYE');
  const n = teams.length;
  const rounds = n - 1;
  const half = n / 2;
  const fixtures: CareerFixture[] = [];
  let idx = 1;

  for (let r = 0; r < rounds; r++) {
    for (let i = 0; i < half; i++) {
      const h = teams[i];
      const a = teams[n - 1 - i];
      if (h !== 'BYE' && a !== 'BYE') {
        fixtures.push({
          id: `car_f_${idx++}`,
          matchday: r + 1,
          homeTeamId: r % 2 === 0 ? h : a,
          awayTeamId: r % 2 === 0 ? a : h,
          played: false,
        });
      }
    }
    const last = teams.pop()!;
    teams.splice(1, 0, last);
  }

  // Second half reverse fixtures
  const firstHalfCount = fixtures.length;
  for (let i = 0; i < firstHalfCount; i++) {
    const f = fixtures[i];
    fixtures.push({
      id: `car_f_${idx++}`,
      matchday: f.matchday + rounds,
      homeTeamId: f.awayTeamId,
      awayTeamId: f.homeTeamId,
      played: false,
    });
  }
  return fixtures.sort((a, b) => a.matchday - b.matchday);
}

function generateYouthProspects(teamId: string, season: number): PlayerData[] {
  const names = ['L. Mendes', 'M. Navarro', 'E. Lindqvist', 'K. Tanaka', 'T. Okonkwo', 'D. Kowalski'];
  const configs: Array<{ pos: Position; sub: SubPosition }> = [
    { pos: 'FWD', sub: 'ST' },
    { pos: 'MID', sub: 'CAM' },
    { pos: 'DEF', sub: 'CB' },
    { pos: 'MID', sub: 'CDM' },
  ];
  return configs.map((c, i) => {
    const ovr = 66 + ((season + i * 3) % 7);
    const pot = 83 + ((season * 2 + i * 5) % 10);
    return {
      id: `youth_${teamId}_s${season}_${i}`,
      name: names[(season + i) % names.length],
      shirtNumber: 30 + i,
      position: c.pos,
      subPosition: c.sub,
      age: 17 + (i % 2),
      nationality: 'Academy',
      ovr,
      potential: pot,
      value: Math.round((ovr - 55) * 0.9),
      wage: 18 + i * 3,
      preferredFoot: i % 3 === 0 ? 'L' : 'R',
      weakFoot: 3,
      skillMoves: 3,
      attributes: {
        pace: ovr + 6,
        shooting: c.pos === 'FWD' ? ovr + 3 : ovr - 12,
        passing: c.pos === 'MID' ? ovr + 3 : ovr - 5,
        dribbling: ovr + 2,
        defending: c.pos === 'DEF' ? ovr + 4 : ovr - 16,
        physical: ovr - 3,
      },
      fitness: 100,
      morale: 88,
      isYouth: true,
    };
  });
}

export function createCareer(userTeamId: string, managerName = 'Manager'): CareerState {
  // Use 10-team Super League (18 matchdays, home & away) for crisp progression
  const leagueTeams = [...CLUB_TEAMS].sort((a, b) => b.ovr - a.ovr);
  const selectedIds: string[] = [userTeamId];
  for (const t of leagueTeams) {
    if (selectedIds.length >= 10) break;
    if (!selectedIds.includes(t.id)) selectedIds.push(t.id);
  }

  const customTeams: Record<string, TeamData> = {};
  for (const id of selectedIds) {
    customTeams[id] = cloneTeam(getTeamById(id));
  }

  const userTeam = customTeams[userTeamId];
  const objective = objectiveForOvr(userTeam.ovr);

  return {
    id: `career_${Date.now()}`,
    managerName: managerName.trim() || 'Manager',
    teamId: userTeamId,
    season: 1,
    leagueTeamIds: selectedIds,
    fixtures: buildRoundRobinFixtures(selectedIds),
    currentMatchday: 1,
    budget: userTeam.budget,
    managerRating: 75,
    objective,
    trainingEnergy: 3,
    youthProspects: generateYouthProspects(userTeamId, 1),
    inbox: [
      {
        id: 'ib_welcome',
        date: 'Week 1',
        from: 'Board of Directors',
        subject: `Welcome to ${userTeam.name}`,
        body: `Your Season 1 objective is: ${objective}. You have €${userTeam.budget}M transfer budget available and 3 weekly training drills.`,
        read: false,
        type: 'board',
      },
    ],
    transferHistory: [],
    customTeams,
    topScorers: {},
    trophies: [],
    seasonComplete: false,
  };
}

export function getCareerTeam(career: CareerState, teamId: string): TeamData {
  return career.customTeams[teamId] || cloneTeam(getTeamById(teamId));
}

export function computeCareerStandings(career: CareerState): GroupStandingRow[] {
  const rows: Record<string, GroupStandingRow> = {};
  for (const id of career.leagueTeamIds) {
    rows[id] = { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points: 0 };
  }
  for (const f of career.fixtures) {
    if (!f.played) continue;
    const h = rows[f.homeTeamId];
    const a = rows[f.awayTeamId];
    const hs = f.homeScore ?? 0;
    const as = f.awayScore ?? 0;
    if (!h || !a) continue;
    h.played += 1;
    a.played += 1;
    h.gf += hs;
    h.ga += as;
    a.gf += as;
    a.ga += hs;
    if (hs > as) {
      h.won += 1;
      h.points += 3;
      a.lost += 1;
    } else if (as > hs) {
      a.won += 1;
      a.points += 3;
      h.lost += 1;
    } else {
      h.drawn += 1;
      a.drawn += 1;
      h.points += 1;
      a.points += 1;
    }
  }
  for (const r of Object.values(rows)) r.gd = r.gf - r.ga;
  return Object.values(rows).sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.gd !== a.gd) return b.gd - a.gd;
    return b.gf - a.gf;
  });
}

function recalcTeamRatings(team: TeamData): void {
  const starters = team.startingIds
    .map((id) => team.players.find((p) => p.id === id))
    .filter((p): p is PlayerData => Boolean(p));
  if (starters.length === 0) return;
  const avg = (arr: PlayerData[]) =>
    Math.round(arr.reduce((s, p) => s + p.ovr, 0) / Math.max(1, arr.length));
  team.ovr = avg(starters);
  team.attack = avg(starters.filter((p) => p.position === 'FWD'));
  team.midfield = avg(starters.filter((p) => p.position === 'MID'));
  team.defense = avg(starters.filter((p) => p.position === 'DEF' || p.position === 'GK'));
}

export function applyCareerMatchResult(career: CareerState, fixtureId: string, summary: MatchResultSummary): CareerState {
  const next: CareerState = JSON.parse(JSON.stringify(career));
  const fix = next.fixtures.find((f) => f.id === fixtureId);
  if (!fix || fix.played) return next;

  fix.played = true;
  fix.homeScore = summary.homeScore;
  fix.awayScore = summary.awayScore;

  // Top scorers
  for (const sc of summary.scorers) {
    if (isOwnGoal(sc)) continue; // own goals never count toward the top-scorer table
    const teamId = sc.team === 'home' ? fix.homeTeamId : fix.awayTeamId;
    const playerId = normalizeScorerId(sc.playerId || '');
    const key = playerId || `${teamId}_${sc.playerName}`;
    if (!next.topScorers[key]) {
      next.topScorers[key] = { playerId, name: sc.playerName, teamId, goals: 0 };
    }
    next.topScorers[key].goals += 1;
  }

  // Update user fitness, morale, manager rating
  const isUserMatch = fix.homeTeamId === next.teamId || fix.awayTeamId === next.teamId;
  if (isUserMatch) {
    const userWon = (fix.homeTeamId === next.teamId && summary.winner === 'home') || (fix.awayTeamId === next.teamId && summary.winner === 'away');
    const isDraw = summary.winner === 'draw';
    next.managerRating = Math.max(30, Math.min(100, next.managerRating + (userWon ? 3 : isDraw ? 0 : -3)));

    const userTeam = next.customTeams[next.teamId];
    if (userTeam) {
      for (const p of userTeam.players) {
        const isStarter = userTeam.startingIds.includes(p.id);
        p.fitness = Math.max(62, Math.min(100, isStarter ? p.fitness - 9 : p.fitness + 8));
        p.morale = Math.max(40, Math.min(100, p.morale + (userWon ? 4 : isDraw ? 0 : -4)));
      }
    }
  }

  // Advance matchday once all fixtures on current matchday complete
  const mdFixtures = next.fixtures.filter((f) => f.matchday === next.currentMatchday);
  if (mdFixtures.every((f) => f.played)) {
    const maxMd = Math.max(...next.fixtures.map((f) => f.matchday));
    if (next.currentMatchday < maxMd) {
      next.currentMatchday += 1;
      next.trainingEnergy = 3; // Reset weekly training energy
      // Weekly recovery so starters are not pinned at the fitness floor all season
      for (const p of next.customTeams[next.teamId]?.players ?? []) p.fitness = Math.min(100, p.fitness + 7);
    } else {
      next.seasonComplete = true;
      const table = computeCareerStandings(next);
      const userRank = table.findIndex((r) => r.teamId === next.teamId) + 1;
      if (userRank === 1) {
        next.trophies.push(`Season ${next.season} Super League Champions`);
        next.budget += 45;
      }
      // Board review of the season objective
      const objectiveMet = userRank <= objectiveTargetRank(next.objective);
      next.managerRating = Math.max(30, Math.min(100, next.managerRating + (objectiveMet ? 10 : -10)));
      const verdict = objectiveMet
        ? `Objective met: ${next.objective}. The board is delighted (manager rating ${next.managerRating}).`
        : `Objective failed: ${next.objective}. The board expects better next season (manager rating ${next.managerRating}).`;
      next.inbox.unshift({
        id: `ib_end_s${next.season}`,
        date: `End of Season ${next.season}`,
        from: 'Board of Directors',
        subject: userRank === 1 ? 'CHAMPIONS!' : `Season ${next.season} Complete — Rank #${userRank}`,
        body: (userRank === 1
          ? `Incredible work! You lifted the Super League trophy and earned a €45M bonus budget for Season ${next.season + 1}.`
          : `You finished #${userRank} in Season ${next.season}. Prepare the squad for next campaign!`) + ` ${verdict}`,
        read: false,
        type: 'board',
      });
    }
  }

  return next;
}

export function simulateCareerMatchday(career: CareerState): CareerState {
  let state = career;
  const pending = state.fixtures.filter((f) => f.matchday === state.currentMatchday && !f.played);
  for (const f of pending) {
    const summary = simulateFullMatchFast(getCareerTeam(state, f.homeTeamId), getCareerTeam(state, f.awayTeamId), true);
    state = applyCareerMatchResult(state, f.id, summary);
  }
  return state;
}

export function simulateOtherMatchdayFixtures(career: CareerState): CareerState {
  let state = career;
  const pending = state.fixtures.filter(
    (f) => f.matchday === state.currentMatchday && !f.played && f.homeTeamId !== state.teamId && f.awayTeamId !== state.teamId,
  );
  for (const f of pending) {
    const summary = simulateFullMatchFast(getCareerTeam(state, f.homeTeamId), getCareerTeam(state, f.awayTeamId), true);
    state = applyCareerMatchResult(state, f.id, summary);
  }
  return state;
}

export function buyPlayerTransfer(
  career: CareerState,
  fromTeamId: string,
  playerId: string,
): { ok: true; career: CareerState } | { ok: false; error: string } {
  if (fromTeamId === career.teamId) return { ok: false, error: 'Player already belongs to your club.' };
  const fromTeam = career.customTeams[fromTeamId];
  const userTeam = career.customTeams[career.teamId];
  if (!fromTeam || !userTeam) return { ok: false, error: 'Club not found.' };
  if (userTeam.players.length >= 26) return { ok: false, error: 'Squad is at maximum capacity (26 players).' };
  if (fromTeam.players.length <= 13) return { ok: false, error: `${fromTeam.name} refuses to sell — minimum squad size reached.` };

  const player = fromTeam.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Player not found.' };
  if (career.budget < player.value) return { ok: false, error: `Insufficient budget (€${career.budget.toFixed(1)}M < €${player.value.toFixed(1)}M).` };

  const next: CareerState = JSON.parse(JSON.stringify(career));
  const fT = next.customTeams[fromTeamId];
  const uT = next.customTeams[next.teamId];
  const idx = fT.players.findIndex((p) => p.id === playerId);
  const [moved] = fT.players.splice(idx, 1);

  removeFromLineup(fT, moved);
  reassignRoles(fT, playerId);

  moved.morale = 88;
  moved.fitness = 98;
  moved.shirtNumber = freeShirt(uT, moved.shirtNumber);
  uT.players.push(moved);
  uT.benchIds.push(moved.id);
  next.budget = Math.round((next.budget - moved.value) * 10) / 10;

  recalcTeamRatings(fT);
  recalcTeamRatings(uT);

  next.transferHistory.unshift({
    type: 'buy',
    playerName: moved.name,
    fee: moved.value,
    fromTeam: fT.name,
    toTeam: uT.name,
    season: next.season,
  });
  next.inbox.unshift({
    id: `ib_buy_${Date.now()}`,
    date: `Week ${next.currentMatchday}`,
    from: 'Transfer Desk',
    subject: `Signed ${moved.name} (€${moved.value}M)`,
    body: `${moved.name} (${moved.ovr} OVR, ${moved.subPosition}) has joined ${uT.name} from ${fT.name}.`,
    read: false,
    type: 'transfer',
  });

  return { ok: true, career: next };
}

export function sellPlayerTransfer(
  career: CareerState,
  playerId: string,
): { ok: true; career: CareerState } | { ok: false; error: string } {
  const userTeam = career.customTeams[career.teamId];
  if (!userTeam) return { ok: false, error: 'Club not found.' };
  if (userTeam.players.length <= 13) return { ok: false, error: 'Cannot sell — minimum squad size of 13 required.' };
  const player = userTeam.players.find((p) => p.id === playerId);
  if (!player) return { ok: false, error: 'Player not found.' };

  const buyers = career.leagueTeamIds.filter(
    (id) => id !== career.teamId && (career.customTeams[id]?.players.length ?? 26) < 26,
  );
  if (buyers.length === 0) return { ok: false, error: 'No club can take this player right now (all squads are full).' };
  const buyerId = buyers[Math.floor(Math.random() * buyers.length)];

  const next: CareerState = JSON.parse(JSON.stringify(career));
  const uT = next.customTeams[next.teamId];
  const bT = next.customTeams[buyerId];
  const idx = uT.players.findIndex((p) => p.id === playerId);
  const [moved] = uT.players.splice(idx, 1);

  removeFromLineup(uT, moved);
  reassignRoles(uT, playerId);

  moved.shirtNumber = freeShirt(bT, moved.shirtNumber);
  bT.players.push(moved);
  bT.benchIds.push(moved.id);
  const fee = Math.round(moved.value * 0.95 * 10) / 10;
  next.budget = Math.round((next.budget + fee) * 10) / 10;

  recalcTeamRatings(uT);
  recalcTeamRatings(bT);

  next.transferHistory.unshift({
    type: 'sell',
    playerName: moved.name,
    fee,
    fromTeam: uT.name,
    toTeam: bT.name,
    season: next.season,
  });
  next.inbox.unshift({
    id: `ib_sell_${Date.now()}`,
    date: `Week ${next.currentMatchday}`,
    from: 'Transfer Desk',
    subject: `Sold ${moved.name} (€${fee}M)`,
    body: `${bT.name} completed the signing of ${moved.name}. Funds added to your transfer budget.`,
    read: false,
    type: 'transfer',
  });

  return { ok: true, career: next };
}

/** Lineup edit for the user's career club (12-7). Slot 0 must be a goalkeeper; ids must belong to the club. */
export function setCareerLineup(
  career: CareerState,
  lineup: {
    startingIds: string[];
    benchIds?: string[];
    captainId?: string;
    penaltyTakerId?: string;
    freeKickTakerId?: string;
    cornerTakerId?: string;
  },
): { ok: true; career: CareerState } | { ok: false; error: string } {
  const team = career.customTeams[career.teamId];
  if (!team) return { ok: false, error: 'Club not found.' };
  const ids = new Set(team.players.map((p) => p.id));
  const starting = lineup.startingIds;
  if (starting.length !== 11 || new Set(starting).size !== 11) return { ok: false, error: 'Pick exactly 11 different starters.' };
  if (starting.some((id) => !ids.has(id))) return { ok: false, error: 'Every starter must belong to your club.' };
  if (team.players.find((p) => p.id === starting[0])?.position !== 'GK') return { ok: false, error: 'The first starter must be a goalkeeper.' };
  const bench = (lineup.benchIds ?? team.players.map((p) => p.id).filter((id) => !starting.includes(id))).filter(
    (id, i, arr) => ids.has(id) && !starting.includes(id) && arr.indexOf(id) === i,
  );

  const next: CareerState = JSON.parse(JSON.stringify(career));
  const t = next.customTeams[next.teamId];
  t.startingIds = [...starting];
  t.benchIds = bench;
  const pick = (id: string | undefined, current: string, fallback: string) =>
    id && ids.has(id) ? id : ids.has(current) ? current : fallback;
  t.captainId = pick(lineup.captainId, t.captainId, starting[0]);
  t.penaltyTakerId = pick(lineup.penaltyTakerId, t.penaltyTakerId, starting[10]);
  t.freeKickTakerId = pick(lineup.freeKickTakerId, t.freeKickTakerId, starting[0]);
  t.cornerTakerId = pick(lineup.cornerTakerId, t.cornerTakerId, starting[0]);
  recalcTeamRatings(t);
  next.customLineup = true;
  return { ok: true, career: next };
}

/**
 * Put `playerId` into starting slot `slot` of the user's club. A player who is already in the XI swaps
 * places with the slot's current player; a bench player replaces them (who goes to the bench).
 */
export function setCareerStarter(
  career: CareerState,
  slot: number,
  playerId: string,
): { ok: true; career: CareerState } | { ok: false; error: string } {
  const team = career.customTeams[career.teamId];
  if (!team) return { ok: false, error: 'Club not found.' };
  if (!Number.isInteger(slot) || slot < 0 || slot > 10) return { ok: false, error: 'Unknown lineup slot.' };
  const starting = [...team.startingIds];
  const current = starting[slot];
  if (current === playerId) return { ok: true, career };
  const existing = starting.indexOf(playerId);
  if (existing >= 0) starting[existing] = current;
  starting[slot] = playerId;
  const benchIds = [current, ...team.benchIds.filter((id) => id !== playerId && id !== current)].filter((id) => !starting.includes(id));
  // A captain or taker who drops out of the XI hands the role to the player who came in.
  const keep = (id: string) => (starting.includes(id) ? id : id === current ? playerId : id);
  return setCareerLineup(career, {
    startingIds: starting,
    benchIds,
    captainId: keep(team.captainId),
    penaltyTakerId: keep(team.penaltyTakerId),
    freeKickTakerId: keep(team.freeKickTakerId),
    cornerTakerId: keep(team.cornerTakerId),
  });
}

export function runTrainingDrill(
  career: CareerState,
  playerId: string,
  focus: 'pace' | 'shooting' | 'passing' | 'dribbling' | 'defending' | 'fitness',
): { ok: true; career: CareerState } | { ok: false; error: string } {
  if (career.trainingEnergy <= 0) return { ok: false, error: 'No weekly training energy left. Play or simulate a matchday to recharge.' };
  const next: CareerState = JSON.parse(JSON.stringify(career));
  const uT = next.customTeams[next.teamId];
  const p = uT?.players.find((pl) => pl.id === playerId);
  if (!p) return { ok: false, error: 'Player not found.' };

  if (focus === 'fitness') {
    p.fitness = Math.min(100, p.fitness + 15);
    p.morale = Math.min(100, p.morale + 4);
  } else {
    const cur = p.attributes[focus];
    p.attributes[focus] = Math.min(99, cur + 2);
    if (p.ovr < p.potential) p.ovr = Math.min(p.potential, p.ovr + 1);
    p.fitness = Math.max(60, p.fitness - 4);
  }
  next.trainingEnergy -= 1;
  recalcTeamRatings(uT);

  next.inbox.unshift({
    id: `ib_train_${Date.now()}`,
    date: `Week ${next.currentMatchday}`,
    from: 'Coaching Staff',
    subject: `Training Complete: ${p.name}`,
    body: `${p.name} completed ${focus} session (${p.ovr} OVR, ${p.fitness}% fitness).`,
    read: false,
    type: 'training',
  });

  return { ok: true, career: next };
}

export function promoteYouthProspect(
  career: CareerState,
  prospectId: string,
): { ok: true; career: CareerState } | { ok: false; error: string } {
  const next: CareerState = JSON.parse(JSON.stringify(career));
  const uT = next.customTeams[next.teamId];
  if (uT.players.length >= 26) return { ok: false, error: 'First team squad is full (26 players).' };
  const idx = next.youthProspects.findIndex((y) => y.id === prospectId);
  if (idx < 0) return { ok: false, error: 'Prospect not found.' };
  const [prospect] = next.youthProspects.splice(idx, 1);
  prospect.shirtNumber = freeShirt(uT, prospect.shirtNumber);
  uT.players.push(prospect);
  uT.benchIds.push(prospect.id);
  next.inbox.unshift({
    id: `ib_youth_${Date.now()}`,
    date: `Week ${next.currentMatchday}`,
    from: 'Youth Academy',
    subject: `Promoted ${prospect.name}`,
    body: `${prospect.name} (${prospect.ovr} OVR / ${prospect.potential} POT) has joined the senior squad.`,
    read: false,
    type: 'youth',
  });
  return { ok: true, career: next };
}

export function startNextCareerSeason(career: CareerState): CareerState {
  const next: CareerState = JSON.parse(JSON.stringify(career));
  next.season += 1;
  next.currentMatchday = 1;
  next.seasonComplete = false;
  next.trainingEnergy = 3;
  next.budget = Math.round((next.budget + 35) * 10) / 10;
  next.fixtures = buildRoundRobinFixtures(next.leagueTeamIds);
  next.topScorers = {};
  next.youthProspects = generateYouthProspects(next.teamId, next.season);
  for (const t of Object.values(next.customTeams)) {
    for (const p of t.players) {
      p.age += 1;
      p.fitness = 100;
      p.morale = 84;
      if (p.age <= 24 && p.ovr < p.potential) p.ovr = Math.min(p.potential, p.ovr + 1);
    }
    recalcTeamRatings(t);
  }
  const userTeam = next.customTeams[next.teamId];
  if (userTeam) next.objective = objectiveForOvr(userTeam.ovr);
  next.inbox.unshift({
    id: `ib_s${next.season}`,
    date: 'Week 1',
    from: 'Board of Directors',
    subject: `Season ${next.season} Begins`,
    body: `€35M fresh investment has been added to your budget (Total: €${next.budget}M). Season ${next.season} objective: ${next.objective}. Good luck!`,
    read: false,
    type: 'board',
  });
  return next;
}
