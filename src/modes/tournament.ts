import { GroupStandingRow, MatchResultSummary, TournamentMatch, TournamentState } from '../game/types';
import { NATIONAL_TEAMS, getTeamById } from '../data/teams';
import { simulateFullMatchFast } from '../game/engine';

function shuffle<T>(items: T[], seed: number): T[] {
  let s = seed >>> 0 || 1337;
  const rand = () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const arr = [...items];
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rand() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}

export function createTournament(userTeamId: string, format: 16 | 32 = 16, seed = Date.now()): TournamentState {
  // getTeamById falls back to TEAMS[0] for unknown ids, which would put that team in two groups.
  if (!NATIONAL_TEAMS.some((t) => t.id === userTeamId)) throw new Error(`Unknown national team: ${userTeamId}`);
  const pool = [...NATIONAL_TEAMS].sort((a, b) => b.ovr - a.ovr);
  const selectedIds: string[] = [userTeamId];
  for (const t of pool) {
    if (selectedIds.length >= format) break;
    if (!selectedIds.includes(t.id)) selectedIds.push(t.id);
  }
  // Seeded pot draw so groups are balanced
  const ordered = selectedIds.map((id) => getTeamById(id)).sort((a, b) => b.ovr - a.ovr);
  const groupCount = format === 32 ? 8 : 4;
  const groupNames = 'ABCDEFGH'.slice(0, groupCount).split('');
  const groups: Record<string, string[]> = {};
  for (const g of groupNames) groups[g] = [];

  for (let pot = 0; pot < 4; pot++) {
    const slice = shuffle(ordered.slice(pot * groupCount, (pot + 1) * groupCount), seed + pot * 97);
    slice.forEach((team, idx) => {
      groups[groupNames[idx]].push(team.id);
    });
  }

  const matches: TournamentMatch[] = [];
  let matchCounter = 1;
  for (const g of groupNames) {
    const [a, b, c, d] = groups[g];
    // 3 matchdays (6 fixtures)
    const pairs: Array<[number, string, string]> = [
      [1, a, b], [1, c, d],
      [2, a, c], [2, b, d],
      [3, a, d], [3, b, c],
    ];
    for (const [md, h, aw] of pairs) {
      matches.push({
        id: `wc_g_${g}_${matchCounter++}`,
        stage: 'group',
        groupName: g,
        matchday: md,
        homeTeamId: h,
        awayTeamId: aw,
        played: false,
      });
    }
  }

  return {
    id: `wc2026_${seed}`,
    name: format === 32 ? 'World Cup 2026 — Full 32' : 'World Cup 2026 — Championship 16',
    format,
    userTeamId,
    teamIds: selectedIds,
    groups,
    matches,
    currentStage: 'group',
    championId: null,
    runnerUpId: null,
    thirdPlaceId: null,
    topScorers: {},
    cleanSheets: {},
    createdAt: new Date().toISOString(),
  };
}

export function computeGroupStandings(tournament: TournamentState, groupName: string): GroupStandingRow[] {
  const teamIds = tournament.groups[groupName] || [];
  const rows: Record<string, GroupStandingRow> = {};
  for (const id of teamIds) {
    rows[id] = { teamId: id, played: 0, won: 0, drawn: 0, lost: 0, gf: 0, ga: 0, gd: 0, points: 0 };
  }

  const groupMatches = tournament.matches.filter((m) => m.stage === 'group' && m.groupName === groupName && m.played);
  for (const m of groupMatches) {
    const h = rows[m.homeTeamId];
    const a = rows[m.awayTeamId];
    const hs = m.homeScore ?? 0;
    const as = m.awayScore ?? 0;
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

  for (const r of Object.values(rows)) {
    r.gd = r.gf - r.ga;
  }

  // Ties on points, GD and GF are broken by a head-to-head mini-league among ALL tied teams
  // (points, GD, GF in matches between them), then OVR, then id. Grouping tied teams first keeps
  // the order transitive, so the table no longer depends on the group's listing order.
  const base = Object.values(rows).sort((a, b) => b.points - a.points || b.gd - a.gd || b.gf - a.gf);
  const out: GroupStandingRow[] = [];
  for (let i = 0; i < base.length; ) {
    let j = i + 1;
    while (j < base.length && base[j].points === base[i].points && base[j].gd === base[i].gd && base[j].gf === base[i].gf) j++;
    const cluster = base.slice(i, j);
    if (cluster.length > 1) {
      const ids = new Set(cluster.map((r) => r.teamId));
      const mini: Record<string, { pts: number; gd: number; gf: number }> = {};
      for (const id of ids) mini[id] = { pts: 0, gd: 0, gf: 0 };
      for (const m of groupMatches) {
        if (!ids.has(m.homeTeamId) || !ids.has(m.awayTeamId)) continue;
        const hs = m.homeScore ?? 0;
        const as = m.awayScore ?? 0;
        mini[m.homeTeamId].gf += hs;
        mini[m.awayTeamId].gf += as;
        mini[m.homeTeamId].gd += hs - as;
        mini[m.awayTeamId].gd += as - hs;
        if (hs > as) mini[m.homeTeamId].pts += 3;
        else if (as > hs) mini[m.awayTeamId].pts += 3;
        else {
          mini[m.homeTeamId].pts += 1;
          mini[m.awayTeamId].pts += 1;
        }
      }
      cluster.sort(
        (a, b) =>
          mini[b.teamId].pts - mini[a.teamId].pts ||
          mini[b.teamId].gd - mini[a.teamId].gd ||
          mini[b.teamId].gf - mini[a.teamId].gf ||
          getTeamById(b.teamId).ovr - getTeamById(a.teamId).ovr ||
          a.teamId.localeCompare(b.teamId),
      );
    }
    out.push(...cluster);
    i = j;
  }
  return out;
}

/** Scorer ids are plain squad ids; strip a legacy live-match "home_"/"away_" prefix so old saves line up. */
export function normalizeScorerId(playerId: string): string {
  return playerId.replace(/^(home|away)_/, '');
}

/** Own goals carry ownGoal: true (team = side credited with the goal). */
export const isOwnGoal = (sc: { playerId: string; ownGoal?: boolean }): boolean => sc.ownGoal === true;

export function applyTournamentResult(
  tournament: TournamentState,
  matchId: string,
  summary: MatchResultSummary,
): TournamentState {
  const next: TournamentState = JSON.parse(JSON.stringify(tournament));
  const match = next.matches.find((m) => m.id === matchId);
  if (!match || match.played) return next;

  match.played = true;
  match.homeScore = summary.homeScore;
  match.awayScore = summary.awayScore;
  match.homePen = summary.homePenScore;
  match.awayPen = summary.awayPenScore;
  match.scorers = summary.scorers.map((sc) => ({ ...sc, playerId: normalizeScorerId(sc.playerId || '') }));

  if (match.stage !== 'group') {
    if (summary.winner === 'home') match.winnerId = match.homeTeamId;
    else if (summary.winner === 'away') match.winnerId = match.awayTeamId;
    else match.winnerId = match.homeTeamId;
  }

  // Track scorers & clean sheets
  for (const sc of summary.scorers) {
    // Own goals stay in the match's scorer list but never count toward the Golden Boot.
    if (isOwnGoal(sc)) continue;
    const teamId = sc.team === 'home' ? match.homeTeamId : match.awayTeamId;
    const playerId = normalizeScorerId(sc.playerId || '');
    const key = playerId || `${teamId}_${sc.playerName}`;
    if (!next.topScorers[key]) {
      next.topScorers[key] = { playerId, name: sc.playerName, teamId, goals: 0 };
    }
    next.topScorers[key].goals += 1;
  }
  if (summary.awayScore === 0) {
    const k = match.homeTeamId;
    if (!next.cleanSheets[k]) next.cleanSheets[k] = { teamId: k, count: 0 };
    next.cleanSheets[k].count += 1;
  }
  if (summary.homeScore === 0) {
    const k = match.awayTeamId;
    if (!next.cleanSheets[k]) next.cleanSheets[k] = { teamId: k, count: 0 };
    next.cleanSheets[k].count += 1;
  }

  advanceTournamentStage(next);
  return next;
}

export function simulateTournamentMatch(tournament: TournamentState, matchId: string, seed?: number): TournamentState {
  const match = tournament.matches.find((m) => m.id === matchId);
  if (!match || match.played) return tournament;
  const allowDraw = match.stage === 'group';
  const summary = simulateFullMatchFast(
    getTeamById(match.homeTeamId),
    getTeamById(match.awayTeamId),
    allowDraw,
    seed,
  );
  return applyTournamentResult(tournament, matchId, summary);
}

// The third-place match is played alongside the final, so it belongs to the 'final' stage for the sim buttons.
const inCurrentStage = (m: TournamentMatch, stage: TournamentState['currentStage']): boolean =>
  m.stage === stage || (stage === 'final' && m.stage === 'third');

export function simulateCurrentStageOthers(tournament: TournamentState): TournamentState {
  let state = tournament;
  const pending = state.matches.filter((m) => inCurrentStage(m, state.currentStage) && !m.played && m.homeTeamId !== state.userTeamId && m.awayTeamId !== state.userTeamId);
  for (const m of pending) {
    state = simulateTournamentMatch(state, m.id);
  }
  return state;
}

export function simulateAllPendingInStage(tournament: TournamentState): TournamentState {
  let state = tournament;
  const stage = state.currentStage;
  const pending = state.matches.filter((m) => inCurrentStage(m, stage) && !m.played);
  for (const m of pending) {
    state = simulateTournamentMatch(state, m.id);
  }
  return state;
}

function advanceTournamentStage(t: TournamentState): void {
  const stage = t.currentStage;
  if (stage === 'complete') return;

  if (stage === 'group') {
    const allGroupDone = t.matches.filter((m) => m.stage === 'group').every((m) => m.played);
    if (!allGroupDone) return;

    const groupNames = Object.keys(t.groups).sort();
    const winners: string[] = [];
    const runners: string[] = [];
    for (const g of groupNames) {
      const table = computeGroupStandings(t, g);
      winners.push(table[0].teamId);
      runners.push(table[1].teamId);
    }

    if (t.format === 32) {
      // Cross pairings: A1-B2, C1-D2, E1-F2, G1-H2, B1-A2, D1-C2, F1-E2, H1-G2
      const pairs: Array<[string, string]> = [
        [winners[0], runners[1]], [winners[2], runners[3]],
        [winners[4], runners[5]], [winners[6], runners[7]],
        [winners[1], runners[0]], [winners[3], runners[2]],
        [winners[5], runners[4]], [winners[7], runners[6]],
      ];
      pairs.forEach(([h, a], idx) => {
        t.matches.push({ id: `wc_r16_${idx + 1}`, stage: 'r16', matchday: 4, homeTeamId: h, awayTeamId: a, played: false });
      });
      t.currentStage = 'r16';
    } else {
      // 16-team format: A1-B2, C1-D2, B1-A2, D1-C2
      const pairs: Array<[string, string]> = [
        [winners[0], runners[1]], [winners[2], runners[3]],
        [winners[1], runners[0]], [winners[3], runners[2]],
      ];
      pairs.forEach(([h, a], idx) => {
        t.matches.push({ id: `wc_qf_${idx + 1}`, stage: 'qf', matchday: 4, homeTeamId: h, awayTeamId: a, played: false });
      });
      t.currentStage = 'qf';
    }
    return;
  }

  if (stage === 'r16') {
    const r16 = t.matches.filter((m) => m.stage === 'r16');
    if (!r16.every((m) => m.played)) return;
    for (let i = 0; i < r16.length; i += 2) {
      t.matches.push({
        id: `wc_qf_${i / 2 + 1}`,
        stage: 'qf',
        matchday: 5,
        homeTeamId: r16[i].winnerId!,
        awayTeamId: r16[i + 1].winnerId!,
        played: false,
      });
    }
    t.currentStage = 'qf';
    return;
  }

  if (stage === 'qf') {
    const qf = t.matches.filter((m) => m.stage === 'qf');
    if (!qf.every((m) => m.played)) return;
    for (let i = 0; i < qf.length; i += 2) {
      t.matches.push({
        id: `wc_sf_${i / 2 + 1}`,
        stage: 'sf',
        matchday: 6,
        homeTeamId: qf[i].winnerId!,
        awayTeamId: qf[i + 1].winnerId!,
        played: false,
      });
    }
    t.currentStage = 'sf';
    return;
  }

  if (stage === 'sf') {
    const sf = t.matches.filter((m) => m.stage === 'sf');
    if (!sf.every((m) => m.played)) return;
    const loser = (m: TournamentMatch) => (m.winnerId === m.homeTeamId ? m.awayTeamId : m.homeTeamId);
    t.matches.push({
      id: 'wc_third',
      stage: 'third',
      matchday: 7,
      homeTeamId: loser(sf[0]),
      awayTeamId: loser(sf[1]),
      played: false,
    });
    t.matches.push({
      id: 'wc_final',
      stage: 'final',
      matchday: 7,
      homeTeamId: sf[0].winnerId!,
      awayTeamId: sf[1].winnerId!,
      played: false,
    });
    t.currentStage = 'final';
    return;
  }

  if (stage === 'final' || stage === 'third') {
    const third = t.matches.find((m) => m.stage === 'third');
    const finalM = t.matches.find((m) => m.stage === 'final');
    if (third?.played) {
      t.thirdPlaceId = third.winnerId || null;
    }
    if (finalM?.played && (!third || third.played)) {
      t.championId = finalM.winnerId || null;
      t.runnerUpId = finalM.winnerId === finalM.homeTeamId ? finalM.awayTeamId : finalM.homeTeamId;
      t.currentStage = 'complete';
    }
  }
}

export function getNextUserTournamentMatch(t: TournamentState): TournamentMatch | null {
  return (
    t.matches.find((m) => !m.played && (m.homeTeamId === t.userTeamId || m.awayTeamId === t.userTeamId)) || null
  );
}
