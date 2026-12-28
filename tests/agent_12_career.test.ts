import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createCareer,
  getCareerTeam,
  computeCareerStandings,
  applyCareerMatchResult,
  simulateCareerMatchday,
  simulateOtherMatchdayFixtures,
  buyPlayerTransfer,
  sellPlayerTransfer,
  runTrainingDrill,
  promoteYouthProspect,
  startNextCareerSeason,
} from '../src/modes/career';
import { CLUB_TEAMS, getTeamById } from '../src/data/teams';
import type { CareerState, MatchResultSummary, TeamData } from '../src/game/types';

// ---------- deterministic Math.random ----------
let seed = 1;
function seededRandom() {
  seed = (seed * 1664525 + 1013904223) >>> 0;
  return seed / 4294967296;
}
beforeEach(() => {
  seed = 12345;
  vi.spyOn(Math, 'random').mockImplementation(seededRandom);
});
afterEach(() => {
  vi.restoreAllMocks();
});

function summary(career: CareerState, fixtureId: string, hs: number, as: number): MatchResultSummary {
  const f = career.fixtures.find((x) => x.id === fixtureId)!;
  const home = getCareerTeam(career, f.homeTeamId);
  const away = getCareerTeam(career, f.awayTeamId);
  const scorers: MatchResultSummary['scorers'] = [];
  for (let i = 0; i < hs; i++) scorers.push({ team: 'home', playerId: home.players[9].id, playerName: home.players[9].name, minute: 10 + i });
  for (let i = 0; i < as; i++) scorers.push({ team: 'away', playerId: away.players[9].id, playerName: away.players[9].name, minute: 50 + i });
  return {
    homeTeamId: f.homeTeamId,
    awayTeamId: f.awayTeamId,
    homeScore: hs,
    awayScore: as,
    winner: hs > as ? 'home' : as > hs ? 'away' : 'draw',
    scorers,
    stats: {} as MatchResultSummary['stats'],
    motmPlayerId: home.players[0].id,
    motmName: home.players[0].name,
    motmRating: 7,
    playerRatings: [],
  };
}

function playWholeSeason(c: CareerState): CareerState {
  let s = c;
  let guard = 0;
  while (!s.seasonComplete) {
    s = simulateCareerMatchday(s);
    if (++guard > 100) throw new Error('season never completes (stuck matchday)');
  }
  return s;
}

function allNumbersFinite(obj: unknown, path = 'root'): string[] {
  const bad: string[] = [];
  const walk = (v: unknown, p: string) => {
    if (typeof v === 'number' && !Number.isFinite(v)) bad.push(p);
    else if (Array.isArray(v)) v.forEach((x, i) => walk(x, `${p}[${i}]`));
    else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) walk(x, `${p}.${k}`);
  };
  walk(obj, path);
  return bad;
}

function startersOf(team: TeamData) {
  return team.startingIds.map((id) => team.players.find((p) => p.id === id)!);
}

// =====================================================================
describe('career creation', () => {
  it('creates a 10-team league containing the user club, with season 1 defaults', () => {
    const c = createCareer('mad', '  Alex  ');
    expect(c.leagueTeamIds).toHaveLength(10);
    expect(new Set(c.leagueTeamIds).size).toBe(10);
    expect(c.leagueTeamIds).toContain('mad');
    expect(c.teamId).toBe('mad');
    expect(c.managerName).toBe('Alex');
    expect(c.season).toBe(1);
    expect(c.currentMatchday).toBe(1);
    expect(c.seasonComplete).toBe(false);
    expect(c.trainingEnergy).toBe(3);
    expect(c.budget).toBe(getTeamById('mad').budget);
    expect(c.youthProspects.length).toBeGreaterThan(0);
    expect(c.inbox.length).toBe(1);
    for (const id of c.leagueTeamIds) expect(c.customTeams[id]).toBeDefined();
  });

  it('blank manager name falls back to "Manager"', () => {
    expect(createCareer('mad', '   ').managerName).toBe('Manager');
  });

  it('works for every selectable club, including the weakest one', () => {
    for (const club of CLUB_TEAMS) {
      const c = createCareer(club.id);
      expect(c.leagueTeamIds).toContain(club.id);
      expect(c.leagueTeamIds).toHaveLength(10);
      expect(c.objective.length).toBeGreaterThan(0);
    }
  });

  it('customTeams are deep copies (mutating career rosters does not touch global team data)', () => {
    const c = createCareer('mad');
    const before = getTeamById('mad').players[0].ovr;
    c.customTeams.mad.players[0].ovr = 1;
    c.customTeams.mad.players.pop();
    expect(getTeamById('mad').players[0].ovr).toBe(before);
    expect(getTeamById('mad').players.length).toBe(18);
  });

  it('getCareerTeam returns the career roster for league clubs and a clone for others', () => {
    const c = createCareer('mad');
    expect(getCareerTeam(c, 'mad')).toBe(c.customTeams.mad);
    const nonLeague = CLUB_TEAMS.find((t) => !c.leagueTeamIds.includes(t.id))!;
    const t = getCareerTeam(c, nonLeague.id);
    expect(t.id).toBe(nonLeague.id);
    t.players[0].ovr = 1;
    expect(getTeamById(nonLeague.id).players[0].ovr).not.toBe(1);
  });
});

// =====================================================================
describe('fixture schedule', () => {
  const c = createCareer('mia');
  const ids = c.leagueTeamIds;

  it('double round robin: 90 fixtures over 18 matchdays, unique ids', () => {
    expect(c.fixtures).toHaveLength(90);
    expect(new Set(c.fixtures.map((f) => f.id)).size).toBe(90);
    const mds = new Set(c.fixtures.map((f) => f.matchday));
    expect([...mds].sort((a, b) => a - b)).toEqual(Array.from({ length: 18 }, (_, i) => i + 1));
    expect(c.fixtures.every((f) => !f.played && f.homeTeamId !== f.awayTeamId)).toBe(true);
  });

  it('every team plays exactly once per matchday', () => {
    for (let md = 1; md <= 18; md++) {
      const fx = c.fixtures.filter((f) => f.matchday === md);
      expect(fx).toHaveLength(5);
      const teams = fx.flatMap((f) => [f.homeTeamId, f.awayTeamId]);
      expect(new Set(teams).size).toBe(10);
    }
  });

  it('every pair meets twice, once at each venue; 9 home + 9 away each', () => {
    for (const a of ids) {
      expect(c.fixtures.filter((f) => f.homeTeamId === a)).toHaveLength(9);
      expect(c.fixtures.filter((f) => f.awayTeamId === a)).toHaveLength(9);
      for (const b of ids) {
        if (a === b) continue;
        expect(c.fixtures.filter((f) => f.homeTeamId === a && f.awayTeamId === b)).toHaveLength(1);
      }
    }
  });

  it('the second half of the season mirrors the first (no rematch inside the same half)', () => {
    for (const half of [[1, 9], [10, 18]]) {
      const fx = c.fixtures.filter((f) => f.matchday >= half[0] && f.matchday <= half[1]);
      const pairs = fx.map((f) => [f.homeTeamId, f.awayTeamId].sort().join('-'));
      expect(new Set(pairs).size).toBe(45);
    }
  });
});

// =====================================================================
describe('league table & applyCareerMatchResult', () => {
  it('initial table is all zeros with 10 rows', () => {
    const t = computeCareerStandings(createCareer('mad'));
    expect(t).toHaveLength(10);
    expect(t.every((r) => r.played === 0 && r.points === 0 && r.gd === 0)).toBe(true);
  });

  it('win/draw/loss produce correct points, goals and goal difference', () => {
    let c = createCareer('mad');
    const md1 = c.fixtures.filter((f) => f.matchday === 1);
    c = applyCareerMatchResult(c, md1[0].id, summary(c, md1[0].id, 3, 1));
    c = applyCareerMatchResult(c, md1[1].id, summary(c, md1[1].id, 2, 2));
    const t = computeCareerStandings(c);
    const row = (id: string) => t.find((r) => r.teamId === id)!;
    expect(row(md1[0].homeTeamId)).toMatchObject({ played: 1, won: 1, points: 3, gf: 3, ga: 1, gd: 2 });
    expect(row(md1[0].awayTeamId)).toMatchObject({ played: 1, lost: 1, points: 0, gf: 1, ga: 3, gd: -2 });
    expect(row(md1[1].homeTeamId)).toMatchObject({ played: 1, drawn: 1, points: 1, gd: 0 });
    expect(row(md1[1].awayTeamId)).toMatchObject({ played: 1, drawn: 1, points: 1, gd: 0 });
    expect(t[0].teamId).toBe(md1[0].homeTeamId);
    expect(t[t.length - 1].teamId).toBe(md1[0].awayTeamId);
  });

  it('does not mutate the input state, ignores duplicates and unknown fixture ids', () => {
    const c = createCareer('mad');
    const snap = JSON.stringify(c);
    const f = c.fixtures[0];
    const c2 = applyCareerMatchResult(c, f.id, summary(c, f.id, 1, 0));
    expect(JSON.stringify(c)).toBe(snap);
    const c3 = applyCareerMatchResult(c2, f.id, summary(c2, f.id, 0, 5));
    expect(c3.fixtures.find((x) => x.id === f.id)).toMatchObject({ homeScore: 1, awayScore: 0 });
    expect(Object.values(c3.topScorers).reduce((s, x) => s + x.goals, 0)).toBe(1);
    const c4 = applyCareerMatchResult(c2, 'nope', summary(c2, f.id, 9, 9));
    expect(JSON.stringify(c4)).toBe(JSON.stringify(c2));
  });

  it('advances the matchday (and recharges training) only once all its fixtures are played', () => {
    let c = createCareer('mad');
    c = { ...c, trainingEnergy: 0 };
    const md1 = c.fixtures.filter((f) => f.matchday === 1);
    for (let i = 0; i < md1.length - 1; i++) {
      c = applyCareerMatchResult(c, md1[i].id, summary(c, md1[i].id, 1, 0));
      expect(c.currentMatchday).toBe(1);
    }
    c = applyCareerMatchResult(c, md1[4].id, summary(c, md1[4].id, 1, 0));
    expect(c.currentMatchday).toBe(2);
    expect(c.trainingEnergy).toBe(3);
  });

  it('user win/loss moves manager rating and morale; rating stays within bounds', () => {
    let c = createCareer('mad');
    const uf = c.fixtures.find((f) => f.matchday === 1 && (f.homeTeamId === 'mad' || f.awayTeamId === 'mad'))!;
    const userHome = uf.homeTeamId === 'mad';
    const win = applyCareerMatchResult(c, uf.id, summary(c, uf.id, userHome ? 2 : 0, userHome ? 0 : 2));
    expect(win.managerRating).toBe(78);
    const loss = applyCareerMatchResult(c, uf.id, summary(c, uf.id, userHome ? 0 : 2, userHome ? 2 : 0));
    expect(loss.managerRating).toBe(72);
    c = { ...c, managerRating: 100 };
    expect(applyCareerMatchResult(c, uf.id, summary(c, uf.id, userHome ? 2 : 0, userHome ? 0 : 2)).managerRating).toBe(100);
    c = { ...c, managerRating: 30 };
    expect(applyCareerMatchResult(c, uf.id, summary(c, uf.id, userHome ? 0 : 2, userHome ? 2 : 0)).managerRating).toBe(30);
  });

  it('"Sim Others" plays every fixture except the user one; user can then play theirs', () => {
    let c = createCareer('mad');
    c = simulateOtherMatchdayFixtures(c);
    const md1 = c.fixtures.filter((f) => f.matchday === 1);
    const user = md1.find((f) => f.homeTeamId === 'mad' || f.awayTeamId === 'mad')!;
    expect(md1.filter((f) => f.played)).toHaveLength(4);
    expect(user.played).toBe(false);
    expect(c.currentMatchday).toBe(1);
    c = applyCareerMatchResult(c, user.id, summary(c, user.id, 1, 1));
    expect(c.currentMatchday).toBe(2);
  });
});

// =====================================================================
describe('full seasons', () => {
  it('a full simulated season completes with consistent table and top scorers', () => {
    const c = playWholeSeason(createCareer('mad'));
    expect(c.seasonComplete).toBe(true);
    expect(c.fixtures.every((f) => f.played)).toBe(true);
    const t = computeCareerStandings(c);
    expect(t.every((r) => r.played === 18 && r.won + r.drawn + r.lost === 18)).toBe(true);
    const goals = c.fixtures.reduce((s, f) => s + (f.homeScore ?? 0) + (f.awayScore ?? 0), 0);
    expect(t.reduce((s, r) => s + r.gf, 0)).toBe(goals);
    expect(t.reduce((s, r) => s + r.gd, 0)).toBe(0);
    const draws = c.fixtures.filter((f) => f.homeScore === f.awayScore).length;
    expect(t.reduce((s, r) => s + r.points, 0)).toBe(3 * (90 - draws) + 2 * draws);
    expect(Object.values(c.topScorers).reduce((s, x) => s + x.goals, 0)).toBe(goals);
    // sorted by points then GD then GF
    for (let i = 1; i < t.length; i++) {
      const a = t[i - 1], b = t[i];
      expect(a.points > b.points || (a.points === b.points && (a.gd > b.gd || (a.gd === b.gd && a.gf >= b.gf)))).toBe(true);
    }
    expect(c.inbox[0].id).toBe('ib_end_s1');
    // further sims after the end are no-ops
    expect(JSON.stringify(simulateCareerMatchday(c))).toBe(JSON.stringify(c));
  });

  it('winning the league awards a trophy and the €45M bonus', () => {
    let c = createCareer('mad');
    const budget0 = c.budget;
    // user wins every match 3-0, others draw 0-0
    while (!c.seasonComplete) {
      for (const f of c.fixtures.filter((x) => x.matchday === c.currentMatchday && !x.played)) {
        const userHome = f.homeTeamId === 'mad';
        const userAway = f.awayTeamId === 'mad';
        c = applyCareerMatchResult(c, f.id, summary(c, f.id, userHome ? 3 : 0, userAway ? 3 : 0));
      }
    }
    expect(computeCareerStandings(c)[0].teamId).toBe('mad');
    expect(c.trophies).toEqual(['Season 1 Super League Champions']);
    expect(c.budget).toBe(budget0 + 45);
    expect(c.inbox[0].subject).toBe('CHAMPIONS!');
  });

  it('startNextCareerSeason resets the season and keeps honours', () => {
    const end = playWholeSeason(createCareer('mad'));
    const n = startNextCareerSeason(end);
    expect(n.season).toBe(2);
    expect(n.currentMatchday).toBe(1);
    expect(n.seasonComplete).toBe(false);
    expect(n.fixtures).toHaveLength(90);
    expect(n.fixtures.every((f) => !f.played)).toBe(true);
    expect(n.topScorers).toEqual({});
    expect(n.budget).toBeCloseTo(end.budget + 35, 5);
    expect(n.trophies).toEqual(end.trophies);
    expect(n.youthProspects.every((y) => y.id.includes('_s2_'))).toBe(true);
    expect(n.customTeams.mad.players[0].age).toBe(end.customTeams.mad.players[0].age + 1);
    expect(computeCareerStandings(n).every((r) => r.played === 0)).toBe(true);
  });

  it('10 seasons back-to-back with random results: no crash, no NaN, invariants hold', () => {
    let c = createCareer('bvb');
    for (let s = 1; s <= 10; s++) {
      c = playWholeSeason(c);
      expect(c.season).toBe(s);
      const t = computeCareerStandings(c);
      expect(t.every((r) => r.played === 18)).toBe(true);
      expect(c.trophies.length).toBeLessThanOrEqual(s);
      expect(allNumbersFinite(c)).toEqual([]);
      for (const id of c.leagueTeamIds) {
        const team = c.customTeams[id];
        expect(team.startingIds).toHaveLength(11);
        expect(new Set(team.players.map((p) => p.id)).size).toBe(team.players.length);
        for (const p of team.players) {
          expect(p.fitness).toBeGreaterThanOrEqual(0);
          expect(p.fitness).toBeLessThanOrEqual(100);
          expect(p.morale).toBeGreaterThanOrEqual(0);
          expect(p.morale).toBeLessThanOrEqual(100);
          expect(p.ovr).toBeLessThanOrEqual(99);
        }
      }
      expect(c.managerRating).toBeGreaterThanOrEqual(30);
      expect(c.managerRating).toBeLessThanOrEqual(100);
      c = startNextCareerSeason(c);
    }
    expect(c.season).toBe(11);
  });
});

// =====================================================================
describe('transfers, training, youth', () => {
  it('buying a player moves him, charges the fee and records history', () => {
    const c = createCareer('mad');
    const seller = c.leagueTeamIds.find((id) => id !== 'mad')!;
    const target = c.customTeams[seller].players[17]; // bench player
    const r = buyPlayerTransfer(c, seller, target.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.career.customTeams.mad.players.some((p) => p.id === target.id)).toBe(true);
    expect(r.career.customTeams[seller].players.some((p) => p.id === target.id)).toBe(false);
    expect(r.career.budget).toBeCloseTo(c.budget - target.value, 5);
    expect(r.career.transferHistory[0]).toMatchObject({ type: 'buy', playerName: target.name });
    expect(c.customTeams.mad.players).toHaveLength(18); // input untouched
  });

  it('buy validation: own club, unknown player, insufficient budget, full squad, seller minimum', () => {
    const c = createCareer('mad');
    const seller = c.leagueTeamIds.find((id) => id !== 'mad')!;
    const p = c.customTeams[seller].players[0];
    expect(buyPlayerTransfer(c, 'mad', c.customTeams.mad.players[0].id).ok).toBe(false);
    expect(buyPlayerTransfer(c, seller, 'ghost').ok).toBe(false);
    expect(buyPlayerTransfer({ ...c, budget: 0 }, seller, p.id).ok).toBe(false);
    const full = JSON.parse(JSON.stringify(c)) as CareerState;
    while (full.customTeams.mad.players.length < 26) full.customTeams.mad.players.push({ ...full.customTeams.mad.players[17], id: `x${full.customTeams.mad.players.length}` });
    expect(buyPlayerTransfer(full, seller, p.id).ok).toBe(false);
    const thin = JSON.parse(JSON.stringify(c)) as CareerState;
    thin.customTeams[seller].players = thin.customTeams[seller].players.slice(0, 13);
    expect(buyPlayerTransfer(thin, seller, p.id).ok).toBe(false);
  });

  it('selling adds 95% of value and refuses below 13 players', () => {
    let c = createCareer('mad');
    const p = c.customTeams.mad.players[17];
    const r = sellPlayerTransfer(c, p.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.career.budget).toBeCloseTo(c.budget + Math.round(p.value * 0.95 * 10) / 10, 5);
    expect(r.career.customTeams.mad.players.some((x) => x.id === p.id)).toBe(false);
    const buyers = r.career.leagueTeamIds.filter((id) => id !== 'mad' && r.career.customTeams[id].players.some((x) => x.id === p.id));
    expect(buyers).toHaveLength(1);
    c = r.career;
    for (let i = 0; i < 4; i++) {
      const bench = c.customTeams.mad.benchIds[c.customTeams.mad.benchIds.length - 1];
      const rr = sellPlayerTransfer(c, bench);
      expect(rr.ok).toBe(true);
      if (rr.ok) c = rr.career;
    }
    expect(c.customTeams.mad.players).toHaveLength(13);
    expect(sellPlayerTransfer(c, c.customTeams.mad.players[12].id).ok).toBe(false);
  });

  it('training uses energy, improves the player and is refused at 0 energy', () => {
    let c = createCareer('mad');
    const p = c.customTeams.mad.players.find((x) => x.ovr < x.potential)!;
    for (let i = 0; i < 3; i++) {
      const r = runTrainingDrill(c, p.id, 'shooting');
      expect(r.ok).toBe(true);
      if (r.ok) c = r.career;
    }
    expect(c.trainingEnergy).toBe(0);
    expect(c.customTeams.mad.players.find((x) => x.id === p.id)!.attributes.shooting).toBe(Math.min(99, p.attributes.shooting + 6));
    expect(runTrainingDrill(c, p.id, 'pace').ok).toBe(false);
    expect(runTrainingDrill(createCareer('mad'), 'ghost', 'pace').ok).toBe(false);
  });

  it('promoting a youth prospect moves him into the squad once', () => {
    const c = createCareer('mad');
    const y = c.youthProspects[0];
    const r = promoteYouthProspect(c, y.id);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.career.customTeams.mad.players.some((p) => p.id === y.id)).toBe(true);
    expect(r.career.youthProspects.some((p) => p.id === y.id)).toBe(false);
    expect(promoteYouthProspect(r.career, y.id).ok).toBe(false);
  });
});

describe('long-run fuzz with transfers/training/youth', () => {
  it('5 seasons of random manager actions keep rosters consistent (no duplicated / lost players)', () => {
    let c = createCareer('ars');
    const totalPlayers = () => Object.values(c.customTeams).reduce((s, t) => s + t.players.length, 0);
    let expectedTotal = totalPlayers();
    for (let season = 0; season < 5; season++) {
      while (!c.seasonComplete) {
        const roll = Math.random();
        const others = c.leagueTeamIds.filter((id) => id !== c.teamId);
        if (roll < 0.25) {
          const club = others[Math.floor(Math.random() * others.length)];
          const pl = c.customTeams[club].players[Math.floor(Math.random() * c.customTeams[club].players.length)];
          const r = buyPlayerTransfer(c, club, pl.id);
          if (r.ok) c = r.career;
        } else if (roll < 0.45) {
          const mine = c.customTeams[c.teamId].players;
          const r = sellPlayerTransfer(c, mine[Math.floor(Math.random() * mine.length)].id);
          if (r.ok) c = r.career;
        } else if (roll < 0.6) {
          const mine = c.customTeams[c.teamId].players;
          const r = runTrainingDrill(c, mine[Math.floor(Math.random() * mine.length)].id, 'passing');
          if (r.ok) c = r.career;
        } else if (roll < 0.65 && c.youthProspects.length) {
          const r = promoteYouthProspect(c, c.youthProspects[0].id);
          if (r.ok) { c = r.career; expectedTotal += 1; }
        } else {
          c = simulateCareerMatchday(c);
        }
        expect(c.budget).toBeGreaterThanOrEqual(0);
      }
      expect(totalPlayers()).toBe(expectedTotal);
      const allIds = Object.values(c.customTeams).flatMap((t) => t.players.map((p) => p.id));
      expect(new Set(allIds).size).toBe(allIds.length);
      for (const t of Object.values(c.customTeams)) {
        expect(t.players.length).toBeGreaterThanOrEqual(13);
        expect(t.startingIds).toHaveLength(11);
        for (const id of [...t.startingIds, ...t.benchIds]) expect(t.players.some((p) => p.id === id)).toBe(true);
        expect(new Set([...t.startingIds, ...t.benchIds]).size).toBe(t.startingIds.length + t.benchIds.length);
      }
      expect(allNumbersFinite(c)).toEqual([]);
      c = startNextCareerSeason(c);
    }
  });
});

// =====================================================================
describe('bugs', () => {
  it('regression: selling your starting goalkeeper leaves an outfield player in goal / scrambles formation slots', () => {
    const c = createCareer('mad');
    const team = c.customTeams.mad;
    const gkId = team.startingIds[0];
    expect(team.players.find((p) => p.id === gkId)!.position).toBe('GK');
    const r = sellPlayerTransfer(c, gkId);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.career.customTeams.mad;
    // Slot 0 of every formation is the goalkeeper; the engine maps startingIds[i] -> slot i.
    const slot0 = after.players.find((p) => p.id === after.startingIds[0])!;
    expect(slot0.position).toBe('GK');
    // the outfield starters must stay in the slots they were in
    for (let i = 1; i < 11; i++) expect(after.startingIds[i]).toBe(team.startingIds[i]);
  });

  it('regression: selling an outfield starter shifts every later starter into the wrong slot and puts the reserve GK up front', () => {
    const c = createCareer('mad');
    const team = c.customTeams.mad;
    const soldIdx = 3; // a defender
    const r = sellPlayerTransfer(c, team.startingIds[soldIdx]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.career.customTeams.mad;
    for (let i = 0; i < 11; i++) if (i !== soldIdx) expect(after.startingIds[i]).toBe(team.startingIds[i]);
    const gks = startersOf(after).filter((p) => p.position === 'GK');
    expect(gks).toHaveLength(1);
  });

  it('regression: buying an AI club\'s starter scrambles that club\'s lineup (reserve GK into the XI)', () => {
    const c = createCareer('mad');
    const seller = 'mci';
    const team = c.customTeams[seller];
    const soldIdx = 2;
    const r = buyPlayerTransfer(c, seller, team.startingIds[soldIdx]);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.career.customTeams[seller];
    for (let i = 0; i < 11; i++) if (i !== soldIdx) expect(after.startingIds[i]).toBe(team.startingIds[i]);
    expect(startersOf(after).filter((p) => p.position === 'GK')).toHaveLength(1);
  });

  it('regression: buying an AI club\'s captain / set-piece taker leaves them pointing at a player no longer at the club', () => {
    const c = createCareer('mad');
    const seller = 'mci';
    const team = c.customTeams[seller];
    const r = buyPlayerTransfer(c, seller, team.penaltyTakerId);
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const after = r.career.customTeams[seller];
    const has = (id: string) => after.players.some((p) => p.id === id);
    expect(has(after.penaltyTakerId)).toBe(true);
    const r2 = buyPlayerTransfer(c, seller, team.captainId);
    if (!r2.ok) throw new Error(r2.error);
    expect(r2.career.customTeams[seller].players.some((p) => p.id === r2.career.customTeams[seller].captainId)).toBe(true);
  });

  it('regression: selling a player can push the (random) buying club above the 26-player squad cap', () => {
    const c = JSON.parse(JSON.stringify(createCareer('mad'))) as CareerState;
    for (const id of c.leagueTeamIds) {
      if (id === 'mad') continue;
      const t = c.customTeams[id];
      while (t.players.length < 26) t.players.push({ ...t.players[17], id: `${id}_pad_${t.players.length}` });
    }
    const r = sellPlayerTransfer(c, c.customTeams.mad.players[17].id);
    if (r.ok) {
      for (const id of r.career.leagueTeamIds) expect(r.career.customTeams[id].players.length).toBeLessThanOrEqual(26);
    }
  });

  it('regression: signed players / promoted youth get shirt numbers already worn in the squad', () => {
    let c = createCareer('mad');
    // promote this season's youth, then next season's: both classes use shirts 30-33
    for (const y of [...c.youthProspects].slice(0, 2)) {
      const r = promoteYouthProspect(c, y.id);
      if (r.ok) c = r.career;
    }
    c = startNextCareerSeason({ ...c, seasonComplete: true });
    for (const y of [...c.youthProspects].slice(0, 2)) {
      const r = promoteYouthProspect(c, y.id);
      if (r.ok) c = r.career;
    }
    // sign a player from another club (his number very likely clashes: all clubs use 1-18)
    const r = buyPlayerTransfer(c, 'mci', c.customTeams.mci.players[17].id);
    if (r.ok) c = r.career;
    const nums = c.customTeams.mad.players.map((p) => p.shirtNumber);
    expect(new Set(nums).size).toBe(nums.length);
  });

  it('regression: starters never recover fitness between weekly matchdays (pinned at the 62% floor all season)', () => {
    let c = createCareer('mad');
    for (let i = 0; i < 9; i++) c = simulateCareerMatchday(c);
    const starters = startersOf(c.customTeams.mad);
    const avg = starters.reduce((s, p) => s + p.fitness, 0) / starters.length;
    // 9 weekly league games should not leave the whole XI at the absolute floor
    expect(avg).toBeGreaterThan(62);
  });

  it('regression: the board never judges the season objective at season end', () => {
    // user finishes bottom while objective is to win the title
    let c = createCareer('mad');
    expect(c.objective).toMatch(/Win/);
    while (!c.seasonComplete) {
      for (const f of c.fixtures.filter((x) => x.matchday === c.currentMatchday && !x.played)) {
        const userHome = f.homeTeamId === 'mad';
        const userAway = f.awayTeamId === 'mad';
        c = applyCareerMatchResult(c, f.id, summary(c, f.id, userAway ? 2 : 1, userHome ? 2 : 1));
      }
    }
    const rank = computeCareerStandings(c).findIndex((r) => r.teamId === 'mad') + 1;
    expect(rank).toBe(10);
    const review = c.inbox[0];
    expect(review.id).toBe('ib_end_s1');
    // The season review should say whether the objective was met
    expect(review.body.toLowerCase()).toMatch(/objective/);
  });
});
