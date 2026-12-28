import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import {
  createTournament,
  computeGroupStandings,
  applyTournamentResult,
  simulateTournamentMatch,
  simulateCurrentStageOthers,
  simulateAllPendingInStage,
  getNextUserTournamentMatch,
} from '../src/modes/tournament';
import { NATIONAL_TEAMS, getTeamById } from '../src/data/teams';
import type { MatchResultSummary, TournamentMatch, TournamentState, TeamMatchStats } from '../src/game/types';

// ---------- helpers ----------

/** Seeded Math.random so simulateTournamentMatch (which seeds the fast sim from Math.random) is deterministic. */
function seedMathRandom(seed: number) {
  let a = seed >>> 0;
  return vi.spyOn(Math, 'random').mockImplementation(() => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  });
}

const emptyStats = (): TeamMatchStats => ({
  possessionTime: 50, shots: 0, shotsOnTarget: 0, xg: 0, passesAttempted: 0, passesCompleted: 0,
  tackles: 0, fouls: 0, corners: 0, offsides: 0, yellowCards: 0, redCards: 0, saves: 0, postHits: 0,
});

function summary(
  m: TournamentMatch,
  homeScore: number,
  awayScore: number,
  pens?: [number, number],
): MatchResultSummary {
  const winner: MatchResultSummary['winner'] = pens
    ? pens[0] > pens[1] ? 'home' : 'away'
    : homeScore > awayScore ? 'home' : awayScore > homeScore ? 'away' : 'draw';
  const home = getTeamById(m.homeTeamId);
  const away = getTeamById(m.awayTeamId);
  const scorers: MatchResultSummary['scorers'] = [];
  for (let i = 0; i < homeScore; i++) scorers.push({ team: 'home', playerId: home.players[9].id, playerName: home.players[9].name, minute: 10 + i });
  for (let i = 0; i < awayScore; i++) scorers.push({ team: 'away', playerId: away.players[9].id, playerName: away.players[9].name, minute: 50 + i });
  return {
    homeTeamId: m.homeTeamId,
    awayTeamId: m.awayTeamId,
    homeScore,
    awayScore,
    homePenScore: pens?.[0],
    awayPenScore: pens?.[1],
    winner,
    scorers,
    stats: { home: emptyStats(), away: emptyStats() },
    motmPlayerId: home.players[9].id,
    motmName: home.players[9].name,
    motmRating: 8,
    playerRatings: [],
  };
}

function findMatch(t: TournamentState, home: string, away: string): TournamentMatch {
  const m = t.matches.find(
    (x) => x.stage === 'group' && ((x.homeTeamId === home && x.awayTeamId === away) || (x.homeTeamId === away && x.awayTeamId === home)),
  );
  if (!m) throw new Error(`no match ${home}-${away}`);
  return m;
}

/** Apply a result given from `home`'s perspective regardless of who is listed at home. */
function result(t: TournamentState, home: string, away: string, hs: number, as: number): TournamentState {
  const m = findMatch(t, home, away);
  return m.homeTeamId === home ? applyTournamentResult(t, m.id, summary(m, hs, as)) : applyTournamentResult(t, m.id, summary(m, as, hs));
}

/** Plays every unplayed match that exists, stage by stage, until complete (or no progress). */
function simEverything(t: TournamentState, maxLoops = 50): TournamentState {
  let s = t;
  for (let i = 0; i < maxLoops && s.currentStage !== 'complete'; i++) {
    const pending = s.matches.filter((m) => !m.played);
    if (pending.length === 0) break;
    for (const m of pending) s = simulateTournamentMatch(s, m.id);
  }
  return s;
}

const loserOf = (m: TournamentMatch) => (m.winnerId === m.homeTeamId ? m.awayTeamId : m.homeTeamId);

function checkCompletedInvariants(t: TournamentState) {
  expect(t.currentStage).toBe('complete');
  const final = t.matches.find((m) => m.stage === 'final')!;
  const third = t.matches.find((m) => m.stage === 'third')!;
  expect(final.played).toBe(true);
  expect(third.played).toBe(true);
  expect(t.championId).toBe(final.winnerId);
  expect(t.runnerUpId).toBe(loserOf(final));
  expect(t.thirdPlaceId).toBe(third.winnerId);
  const podium = new Set([t.championId, t.runnerUpId, t.thirdPlaceId, loserOf(third)]);
  expect(podium.size).toBe(4);

  // Group winners & runners-up are exactly the teams in the first knockout round.
  const firstKo = t.format === 32 ? 'r16' : 'qf';
  const koTeams = new Set(t.matches.filter((m) => m.stage === firstKo).flatMap((m) => [m.homeTeamId, m.awayTeamId]));
  const advancers = new Set<string>();
  for (const g of Object.keys(t.groups)) {
    const table = computeGroupStandings(t, g);
    expect(table.every((r) => r.played === 3)).toBe(true);
    advancers.add(table[0].teamId);
    advancers.add(table[1].teamId);
  }
  expect(koTeams).toEqual(advancers);

  // Every knockout match: winner is a participant; scores/pens consistent; draws decided on pens.
  const rounds: TournamentMatch['stage'][] = t.format === 32 ? ['r16', 'qf', 'sf'] : ['qf', 'sf'];
  for (const m of t.matches.filter((x) => x.stage !== 'group')) {
    expect([m.homeTeamId, m.awayTeamId]).toContain(m.winnerId);
    expect(m.homeTeamId).not.toBe(m.awayTeamId);
    const hs = m.homeScore!, as = m.awayScore!;
    if (hs !== as) expect(m.winnerId).toBe(hs > as ? m.homeTeamId : m.awayTeamId);
    else {
      expect(m.homePen).toBeDefined();
      expect(m.homePen).not.toBe(m.awayPen);
      expect(m.winnerId).toBe(m.homePen! > m.awayPen! ? m.homeTeamId : m.awayTeamId);
    }
  }
  // Each round's participants are exactly the previous round's winners; no team twice in a round.
  let prevWinners = [...koTeams];
  for (let i = 0; i < rounds.length; i++) {
    const ms = t.matches.filter((m) => m.stage === rounds[i]);
    const teams = ms.flatMap((m) => [m.homeTeamId, m.awayTeamId]);
    expect(new Set(teams).size).toBe(teams.length);
    expect(new Set(teams)).toEqual(new Set(prevWinners));
    prevWinners = ms.map((m) => m.winnerId!);
  }
  expect(new Set([final.homeTeamId, final.awayTeamId])).toEqual(new Set(prevWinners));
  // Golden boot total equals total goals scored
  const goals = t.matches.reduce((a, m) => a + (m.homeScore ?? 0) + (m.awayScore ?? 0), 0);
  const booted = Object.values(t.topScorers).reduce((a, s) => a + s.goals, 0);
  expect(booted).toBe(goals);
}

let rndSpy: ReturnType<typeof seedMathRandom> | null = null;
beforeEach(() => { rndSpy = seedMathRandom(12345); });
afterEach(() => { rndSpy?.mockRestore(); rndSpy = null; });

// ---------- creation ----------

describe('createTournament', () => {
  for (const format of [16, 32] as const) {
    it(`format ${format}: right number of unique teams, groups of 4, full round-robin`, () => {
      const t = createTournament('usa', format, 42);
      expect(t.teamIds).toHaveLength(format);
      expect(new Set(t.teamIds).size).toBe(format);
      expect(t.teamIds).toContain('usa');
      const groupNames = Object.keys(t.groups);
      expect(groupNames).toHaveLength(format / 4);
      const inGroups = Object.values(t.groups).flat();
      expect(inGroups).toHaveLength(format);
      expect(new Set(inGroups)).toEqual(new Set(t.teamIds));
      expect(t.matches).toHaveLength((format / 4) * 6);
      expect(t.currentStage).toBe('group');
      expect(t.championId).toBeNull();
      for (const g of groupNames) {
        const ms = t.matches.filter((m) => m.groupName === g);
        const pairs = new Set(ms.map((m) => [m.homeTeamId, m.awayTeamId].sort().join('-')));
        expect(pairs.size).toBe(6);
        for (const md of [1, 2, 3]) {
          const teams = ms.filter((m) => m.matchday === md).flatMap((m) => [m.homeTeamId, m.awayTeamId]);
          expect(new Set(teams).size).toBe(4);
        }
      }
      expect(new Set(t.matches.map((m) => m.id)).size).toBe(t.matches.length);
    });
  }

  it('weakest nation can still be picked and is in the tournament', () => {
    const weakest = [...NATIONAL_TEAMS].sort((a, b) => a.ovr - b.ovr)[0];
    for (const format of [16, 32] as const) {
      const t = createTournament(weakest.id, format, 7);
      expect(t.teamIds).toContain(weakest.id);
      expect(new Set(Object.values(t.groups).flat()).size).toBe(format);
    }
  });

  it('pot draw keeps the top seeds in different groups and is seed-deterministic', () => {
    const t1 = createTournament('arg', 16, 99);
    const t2 = createTournament('arg', 16, 99);
    expect(t2.groups).toEqual(t1.groups);
    const top4 = [...t1.teamIds].map(getTeamById).sort((a, b) => b.ovr - a.ovr).slice(0, 4).map((x) => x.id);
    const groupOf = (id: string) => Object.keys(t1.groups).find((g) => t1.groups[g].includes(id));
    expect(new Set(top4.map(groupOf)).size).toBe(4);
  });

  it('regression: unknown team id must not produce a tournament with a duplicated team', () => {
    // getTeamById falls back to TEAMS[0] (Argentina), so Argentina ends up in two groups.
    let t: TournamentState | null = null;
    try { t = createTournament('not_a_team', 16, 1); } catch { t = null; }
    if (t) {
      const all = Object.values(t.groups).flat();
      expect(new Set(all).size).toBe(all.length);
    }
  });
});

// ---------- standings ----------

describe('computeGroupStandings', () => {
  it('counts points, goals and goal difference correctly', () => {
    let t = createTournament('arg', 16, 5);
    const [a, b, c, d] = t.groups.A;
    t = result(t, a, b, 3, 1);
    t = result(t, c, d, 0, 0);
    t = result(t, a, c, 0, 2);
    const rows = Object.fromEntries(computeGroupStandings(t, 'A').map((r) => [r.teamId, r]));
    expect(rows[a]).toMatchObject({ played: 2, won: 1, lost: 1, drawn: 0, gf: 3, ga: 3, gd: 0, points: 3 });
    expect(rows[b]).toMatchObject({ played: 1, lost: 1, gf: 1, ga: 3, gd: -2, points: 0 });
    expect(rows[c]).toMatchObject({ played: 2, won: 1, drawn: 1, gf: 2, ga: 0, gd: 2, points: 4 });
    expect(rows[d]).toMatchObject({ played: 1, drawn: 1, points: 1 });
    expect(computeGroupStandings(t, 'A')[0].teamId).toBe(c);
  });

  it('two-way tie on points, GD and GF is broken by head-to-head (even against a higher-rated team)', () => {
    let t = createTournament('arg', 16, 5);
    const ids = [...t.groups.A].sort((x, y) => getTeamById(y).ovr - getTeamById(x).ovr);
    const [strong, weak, c, d] = ids; // weak beats strong head-to-head
    t = result(t, weak, strong, 1, 0);
    t = result(t, strong, c, 2, 0); // strong: 3pts gf2 ga1
    t = result(t, weak, c, 1, 0);
    t = result(t, weak, d, 0, 1);
    t = result(t, strong, d, 1, 0);
    t = result(t, c, d, 0, 0);
    // strong: L0-1, W2-0, W1-0 => 6 pts, gf3 ga1 ; weak: W1-0, W1-0, L0-1 => 6 pts gf2 ga1 -> not tied on GF.
    const rows = computeGroupStandings(t, 'A');
    expect(rows[0].teamId).toBe(strong); // GF tiebreak precedes h2h in this implementation
    // Now an exact tie: rebuild so both end 6 pts, +2, gf3
    let u = createTournament('arg', 16, 5);
    u = result(u, weak, strong, 1, 0);
    u = result(u, strong, c, 2, 0);
    u = result(u, weak, c, 2, 0);
    u = result(u, weak, d, 0, 1);
    u = result(u, strong, d, 1, 0);
    u = result(u, c, d, 0, 0);
    // strong: 6pts gf3 ga1 ; weak: 6pts gf3 ga1 -> h2h: weak
    const rows2 = computeGroupStandings(u, 'A');
    expect(rows2[0].teamId).toBe(weak);
    expect(rows2[1].teamId).toBe(strong);
  });

  it('regression: three-way tie with cyclic head-to-head gives a consistent order regardless of group listing order', () => {
    let t = createTournament('arg', 16, 5);
    const [a, b, c, d] = t.groups.A;
    t = result(t, a, b, 1, 0);
    t = result(t, b, c, 1, 0);
    t = result(t, c, a, 1, 0);
    t = result(t, a, d, 0, 0);
    t = result(t, b, d, 0, 0);
    t = result(t, c, d, 0, 0);
    // a, b, c all: 4 pts, GD 0, GF 1, and the mini-league between them is fully level.
    const orders = new Set<string>();
    const perms = [[a, b, c, d], [b, c, a, d], [c, a, b, d], [d, c, b, a]];
    for (const p of perms) {
      const tt: TournamentState = { ...t, groups: { ...t.groups, A: p } };
      orders.add(computeGroupStandings(tt, 'A').map((r) => r.teamId).join(','));
    }
    // The pairwise h2h comparator is non-transitive here, so the table depends on listing order.
    expect(orders.size).toBe(1);
  });

  it('unknown group name returns an empty table instead of crashing', () => {
    const t = createTournament('arg', 16, 5);
    expect(computeGroupStandings(t, 'Z')).toEqual([]);
  });
});

// ---------- applyTournamentResult ----------

describe('applyTournamentResult', () => {
  it('does not mutate the previous state and ignores replays / unknown ids', () => {
    const t = createTournament('arg', 16, 3);
    const snapshot = JSON.stringify(t);
    const m = t.matches[0];
    const t2 = applyTournamentResult(t, m.id, summary(m, 2, 1));
    expect(JSON.stringify(t)).toBe(snapshot);
    expect(t2.matches[0].played).toBe(true);
    const t3 = applyTournamentResult(t2, m.id, summary(m, 5, 5));
    expect(t3.matches[0].homeScore).toBe(2);
    expect(Object.values(t3.topScorers).reduce((a, s) => a + s.goals, 0)).toBe(3);
    const t4 = applyTournamentResult(t2, 'nope', summary(m, 1, 0));
    expect(t4.matches).toEqual(t2.matches);
  });

  it('records clean sheets and golden boot', () => {
    let t = createTournament('arg', 16, 3);
    const m = t.matches[0];
    t = applyTournamentResult(t, m.id, summary(m, 2, 0));
    expect(t.cleanSheets[m.homeTeamId]?.count).toBe(1);
    expect(t.cleanSheets[m.awayTeamId]).toBeUndefined();
    const scorer = getTeamById(m.homeTeamId).players[9];
    expect(t.topScorers[scorer.id]).toMatchObject({ goals: 2, teamId: m.homeTeamId });
    const m2 = t.matches[1];
    t = applyTournamentResult(t, m2.id, summary(m2, 0, 0));
    expect(t.cleanSheets[m2.homeTeamId]?.count).toBe(1);
    expect(t.cleanSheets[m2.awayTeamId]?.count).toBe(1);
  });

  it('group stage completes into the correct QF bracket (A1-B2, C1-D2, B1-A2, D1-C2)', () => {
    let t = createTournament('arg', 16, 11);
    // Deterministic group results: first-listed team wins everything, 2nd beats 3rd & 4th, 3rd beats 4th.
    for (const g of Object.keys(t.groups)) {
      const [a, b, c, d] = t.groups[g];
      t = result(t, a, b, 1, 0); t = result(t, a, c, 2, 0); t = result(t, a, d, 3, 0);
      t = result(t, b, c, 1, 0); t = result(t, b, d, 2, 0); t = result(t, c, d, 1, 0);
    }
    expect(t.currentStage).toBe('qf');
    const qf = t.matches.filter((m) => m.stage === 'qf');
    const G = t.groups;
    expect(qf.map((m) => [m.homeTeamId, m.awayTeamId])).toEqual([
      [G.A[0], G.B[1]], [G.C[0], G.D[1]], [G.B[0], G.A[1]], [G.D[0], G.C[1]],
    ]);
  });

  it('knockout draw is decided by the shootout winner (away wins on pens)', () => {
    let t = createTournament('arg', 16, 11);
    t = simulateAllPendingInStage(t);
    expect(t.currentStage).toBe('qf');
    const qf = t.matches.find((m) => m.stage === 'qf')!;
    t = applyTournamentResult(t, qf.id, summary(qf, 1, 1, [3, 4]));
    const after = t.matches.find((m) => m.id === qf.id)!;
    expect(after.winnerId).toBe(qf.awayTeamId);
    expect(after.homePen).toBe(3);
    expect(after.awayPen).toBe(4);
  });

  it('final and third-place: champion, runner-up and third are set only when both are played (any order)', () => {
    let t = createTournament('arg', 16, 21);
    for (let i = 0; i < 3; i++) t = simulateAllPendingInStage(t); // group, qf, sf
    expect(t.currentStage).toBe('final');
    const final = t.matches.find((m) => m.stage === 'final')!;
    const third = t.matches.find((m) => m.stage === 'third')!;
    // Final first
    let a = applyTournamentResult(t, final.id, summary(final, 0, 2));
    expect(a.currentStage).toBe('final');
    expect(a.championId).toBeNull();
    a = applyTournamentResult(a, third.id, summary(third, 3, 1));
    expect(a.currentStage).toBe('complete');
    expect(a.championId).toBe(final.awayTeamId);
    expect(a.runnerUpId).toBe(final.homeTeamId);
    expect(a.thirdPlaceId).toBe(third.homeTeamId);
    // Third place first
    let b = applyTournamentResult(t, third.id, summary(third, 0, 0, [5, 4]));
    expect(b.thirdPlaceId).toBe(third.homeTeamId);
    expect(b.currentStage).toBe('final');
    b = applyTournamentResult(b, final.id, summary(final, 1, 1, [2, 4]));
    expect(b.currentStage).toBe('complete');
    expect(b.championId).toBe(final.awayTeamId);
  });
});

// ---------- full tournaments ----------

describe('playing tournaments to the end', () => {
  it('200 random tournaments (16 and 32 teams) reach a valid champion with consistent bracket', () => {
    const nat = NATIONAL_TEAMS.map((x) => x.id);
    for (let i = 0; i < 200; i++) {
      const format = i % 2 === 0 ? 16 : 32;
      const t = simEverything(createTournament(nat[i % nat.length], format, 1000 + i));
      checkCompletedInvariants(t);
    }
  });

  it('group-mates are in opposite halves of the bracket (cannot meet before the final)', () => {
    for (const format of [16, 32] as const) {
      for (let i = 0; i < 20; i++) {
        const t = simEverything(createTournament('arg', format, 500 + i));
        const sf = t.matches.filter((m) => m.stage === 'sf');
        // Teams that reached each SF-half via their first knockout round
        const firstKo = t.matches.filter((m) => m.stage === (format === 32 ? 'r16' : 'qf'));
        const half = firstKo.length / 2;
        const halfTeams = [firstKo.slice(0, half), firstKo.slice(half)].map((ms) => new Set(ms.flatMap((m) => [m.homeTeamId, m.awayTeamId])));
        for (const g of Object.keys(t.groups)) {
          const table = computeGroupStandings(t, g);
          const w = table[0].teamId, r = table[1].teamId;
          expect(halfTeams[0].has(w)).not.toBe(halfTeams[0].has(r));
        }
        expect(sf).toHaveLength(2);
      }
    }
  });

  it('getNextUserTournamentMatch is null once the user is out or the tournament is over', () => {
    const t = simEverything(createTournament('gha', 16, 77));
    expect(getNextUserTournamentMatch(t)).toBeNull();
  });

  it('regression: pressing "Sim Whole <stage>" repeatedly finishes the tournament (third-place match gets simulated)', () => {
    for (const format of [16, 32] as const) {
      let t = createTournament('arg', format, 31);
      for (let i = 0; i < 10 && t.currentStage !== 'complete'; i++) t = simulateAllPendingInStage(t);
      const third = t.matches.find((m) => m.stage === 'third');
      expect(third?.played).toBe(true);
      expect(t.currentStage).toBe('complete');
      expect(t.championId).not.toBeNull();
    }
  });

  it('regression: user who wins every match and uses "Sim Other Fixtures" is crowned champion', () => {
    for (const format of [16, 32] as const) {
      let t = createTournament('gha', format, 8);
      for (let guard = 0; guard < 40 && t.currentStage !== 'complete'; guard++) {
        t = simulateCurrentStageOthers(t);
        const next = getNextUserTournamentMatch(t);
        if (!next) break;
        const userHome = next.homeTeamId === t.userTeamId;
        t = applyTournamentResult(t, next.id, userHome ? summary(next, 2, 0) : summary(next, 0, 2));
      }
      // The user's final has been played...
      const final = t.matches.find((m) => m.stage === 'final');
      expect(final?.played).toBe(true);
      expect(final?.winnerId).toBe('gha');
      // ...but the third-place match is never simulated by "Sim Other Fixtures", so no champion is crowned.
      expect(t.currentStage).toBe('complete');
      expect(t.championId).toBe('gha');
    }
  });

  it('user who loses every group game is eliminated and the rest can be simmed with per-match Sim', () => {
    let t = createTournament('gha', 16, 9);
    for (let guard = 0; guard < 10; guard++) {
      const next = getNextUserTournamentMatch(t);
      if (!next) break;
      const userHome = next.homeTeamId === 'gha';
      t = applyTournamentResult(t, next.id, userHome ? summary(next, 0, 3) : summary(next, 3, 0));
    }
    t = simulateCurrentStageOthers(t);
    expect(t.currentStage).toBe('qf');
    expect(t.matches.filter((m) => m.stage === 'qf').some((m) => m.homeTeamId === 'gha' || m.awayTeamId === 'gha')).toBe(false);
    expect(getNextUserTournamentMatch(t)).toBeNull();
    t = simEverything(t);
    checkCompletedInvariants(t);
    expect(t.championId).not.toBe('gha');
  });

  it('state survives a JSON save/load round trip mid-tournament', () => {
    let t = createTournament('fra', 32, 4);
    t = simulateAllPendingInStage(t);
    const loaded: TournamentState = JSON.parse(JSON.stringify(t));
    const done = simEverything(loaded);
    checkCompletedInvariants(done);
  });
});
