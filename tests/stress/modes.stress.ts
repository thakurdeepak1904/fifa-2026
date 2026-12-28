/**
 * Modes stress: many World Cups played to the end and long multi-season careers with random
 * transfers, training and youth promotions. Checks the bracket, tables and squads stay valid.
 */
import { describe, it, expect } from 'vitest';
import { createTournament, simulateAllPendingInStage } from '../../src/modes/tournament';
import {
  buyPlayerTransfer, createCareer, promoteYouthProspect, runTrainingDrill, sellPlayerTransfer,
  simulateCareerMatchday, startNextCareerSeason, computeCareerStandings, setCareerStarter,
} from '../../src/modes/career';
import { TEAMS } from '../../src/data/teams';
import type { CareerState, TournamentState } from '../../src/game/types';
import { envInt, report } from './report';

function rng(seed: number) {
  let s = seed >>> 0;
  return () => { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296; };
}

function checkTournament(t: TournamentState): string | null {
  if (t.currentStage !== 'complete') return `stuck at ${t.currentStage}`;
  if (!t.championId || !t.runnerUpId || !t.thirdPlaceId) return 'missing podium';
  if (new Set([t.championId, t.runnerUpId, t.thirdPlaceId]).size !== 3) return 'duplicate podium team';
  const unplayed = t.matches.filter((m) => !m.played);
  if (unplayed.length) return `${unplayed.length} unplayed matches`;
  for (const m of t.matches) {
    if (m.stage !== 'group' && m.homeScore === m.awayScore && m.homePen === undefined) return `knockout ${m.id} drawn with no penalties`;
  }
  for (const sc of Object.values(t.topScorers)) if (!(sc.goals > 0)) return `bad scorer tally ${JSON.stringify(sc)}`;
  return null;
}

function checkCareer(c: CareerState): string | null {
  const ids = new Set<string>();
  for (const [teamId, team] of Object.entries(c.customTeams)) {
    if (team.startingIds.length !== 11) return `${teamId} has ${team.startingIds.length} starters`;
    if (new Set(team.startingIds).size !== 11) return `${teamId} duplicate starters`;
    const squad = new Set(team.players.map((p) => p.id));
    for (const id of [...team.startingIds, ...team.benchIds]) if (!squad.has(id)) return `${teamId} lineup has missing player ${id}`;
    if (team.players.length > 26 || team.players.length < 11) return `${teamId} squad size ${team.players.length}`;
    for (const p of team.players) {
      if (ids.has(p.id)) return `player ${p.id} in two squads`;
      ids.add(p.id);
      if (!Object.values(p.attributes).every((v) => Number.isFinite(v) && v >= 0 && v <= 100)) return `${p.id} bad attributes`;
    }
    const nums = team.players.map((p) => p.shirtNumber);
    if (new Set(nums).size !== nums.length) return `${teamId} duplicate shirt numbers`;
  }
  if (!Number.isFinite(c.budget)) return 'budget not finite';
  if (!Number.isFinite(c.managerRating) || c.managerRating < 0 || c.managerRating > 100) return `manager rating ${c.managerRating}`;
  const table = computeCareerStandings(c);
  if (table.length !== c.leagueTeamIds.length) return 'table size';
  return null;
}

describe('modes stress', () => {
  it('plays many full World Cups to a valid finish', () => {
    const N = envInt('STRESS_TOURNAMENTS', 300);
    const failures: string[] = [];
    const t0 = performance.now();
    let maxStages = 0;
    for (let i = 0; i < N; i++) {
      const team = TEAMS[i % TEAMS.length];
      let t: TournamentState;
      try {
        t = createTournament(team.id, i % 2 ? 32 : 16, 5000 + i);
      } catch (e) {
        // 32-team World Cups need 32 nations; club sides may not be eligible.
        continue;
      }
      let guard = 0;
      while (t.currentStage !== 'complete' && guard < 20) { t = simulateAllPendingInStage(t); guard++; }
      maxStages = Math.max(maxStages, guard);
      const err = checkTournament(t);
      if (err) failures.push(`tournament ${i} (${team.id}, ${t.format}): ${err}`);
      if (failures.length > 10) break;
    }
    report('tournaments', { tournaments: N, seconds: +((performance.now() - t0) / 1000).toFixed(1), maxStages, failures: failures.length });
    expect(failures).toEqual([]);
  });

  it('runs long careers with random transfers, training and youth without corrupting squads', () => {
    const careers = envInt('STRESS_CAREERS', 6);
    const seasons = envInt('STRESS_SEASONS', 8);
    const failures: string[] = [];
    const t0 = performance.now();
    const realRandom = Math.random;
    const r = rng(77);
    Math.random = r; // career code uses Math.random; make the run repeatable
    let buys = 0, sells = 0, drills = 0, promotions = 0, lineupChanges = 0, maxJsonKB = 0;
    try {
      for (let k = 0; k < careers; k++) {
        const clubs = TEAMS.filter((t) => (t as any).type === 'club' || (t as any).isClub);
        const start = (clubs.length ? clubs : TEAMS)[k % (clubs.length || TEAMS.length)];
        let c = createCareer(start.id, `Stress ${k}`);
        for (let season = 0; season < seasons; season++) {
          let guard = 0;
          while (!c.seasonComplete && guard < 200) {
            // Random management between matchdays.
            const user = c.customTeams[c.teamId];
            if (r() < 0.3) {
              const others = c.leagueTeamIds.filter((id) => id !== c.teamId);
              const from = c.customTeams[others[Math.floor(r() * others.length)]];
              const pick = from?.players[Math.floor(r() * from.players.length)];
              if (pick) { const res = buyPlayerTransfer(c, from.id, pick.id); if (res.ok) { c = res.career; buys++; } }
            }
            if (r() < 0.25 && user.players.length) {
              const pick = user.players[Math.floor(r() * user.players.length)];
              const res = sellPlayerTransfer(c, pick.id); if (res.ok) { c = res.career; sells++; }
            }
            if (r() < 0.5) {
              const u = c.customTeams[c.teamId];
              const pick = u.players[Math.floor(r() * u.players.length)];
              const focus = (['pace', 'shooting', 'passing', 'dribbling', 'defending', 'fitness'] as const)[Math.floor(r() * 6)];
              const res = runTrainingDrill(c, pick.id, focus); if (res.ok) { c = res.career; drills++; }
            }
            if (r() < 0.1 && c.youthProspects.length) {
              const res = promoteYouthProspect(c, c.youthProspects[0].id); if (res.ok) { c = res.career; promotions++; }
            }
            if (r() < 0.4) {
              // Pick a random squad member (signings and youth included) for a random XI slot.
              const u = c.customTeams[c.teamId];
              const pick = u.players[Math.floor(r() * u.players.length)];
              const res = setCareerStarter(c, Math.floor(r() * 11), pick.id); if (res.ok) { c = res.career; lineupChanges++; }
            }
            c = simulateCareerMatchday(c);
            guard++;
            const err = checkCareer(c);
            if (err) { failures.push(`career ${k} season ${c.season} matchday ${c.currentMatchday}: ${err}`); break; }
          }
          if (!c.seasonComplete) failures.push(`career ${k} season ${c.season} never completed (${guard} matchdays)`);
          maxJsonKB = Math.max(maxJsonKB, JSON.stringify(c).length / 1024);
          if (failures.length) break;
          c = startNextCareerSeason(c);
        }
        if (failures.length > 5) break;
      }
    } finally {
      Math.random = realRandom;
    }
    report('careers', {
      careers, seasons, seconds: +((performance.now() - t0) / 1000).toFixed(1), buys, sells, drills, promotions, lineupChanges,
      maxCareerJsonKB: +maxJsonKB.toFixed(0), failures: failures.length,
    });
    expect(failures).toEqual([]);
  });
});
