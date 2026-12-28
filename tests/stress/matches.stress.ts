/**
 * Engine stress: many full matches back to back across every team, difficulty, weather,
 * half length and frame-rate pattern, half of them with a random-input "human".
 * Checks every few ticks that nothing goes NaN, leaves the stadium, gets stuck or grows without bound,
 * and records per-tick cost.
 */
import { describe, it, expect } from 'vitest';
import { createEmptyInput, createMatchState, stepMatch, buildMatchSummary, startSecondHalf } from '../../src/game/engine';
import { TEAMS } from '../../src/data/teams';
import type { ControlInput, Difficulty, MatchSettings, MatchState, Weather } from '../../src/game/types';
import { envInt, report } from './report';

const DIFFS: Difficulty[] = ['amateur', 'semi-pro', 'professional', 'world-class', 'legendary'] as Difficulty[];
const WEATHERS: Weather[] = ['clear', 'rain', 'snow'] as Weather[];

function rng(seed: number) {
  let s = seed >>> 0;
  return () => {
    s = (s * 1664525 + 1013904223) >>> 0;
    return s / 4294967296;
  };
}

function randomInput(r: () => number, prev: ControlInput): ControlInput {
  const i = createEmptyInput();
  // Hold a direction for a while, mash buttons now and then.
  i.moveX = r() < 0.1 ? r() * 2 - 1 : prev.moveX;
  i.moveZ = r() < 0.1 ? r() * 2 - 1 : prev.moveZ;
  i.sprint = r() < 0.5;
  i.passJustPressed = r() < 0.03;
  i.pass = i.passJustPressed;
  i.throughJustPressed = r() < 0.01;
  i.lobJustPressed = r() < 0.01;
  i.switchPlayerJustPressed = r() < 0.01;
  i.shoot = r() < 0.04 ? true : prev.shoot && r() < 0.9;
  i.shootHoldTime = i.shoot ? prev.shootHoldTime + 1 / 60 : 0;
  i.shootJustReleased = prev.shoot && !i.shoot;
  i.finesse = r() < 0.2;
  i.chip = r() < 0.05;
  i.skillMoveJustPressed = r() < 0.005;
  return i;
}

function checkState(s: MatchState, where: string): string | null {
  const fin = (v: number) => Number.isFinite(v);
  const b = s.ball;
  if (![b.pos.x, b.pos.y, b.pos.z, b.vel.x, b.vel.y, b.vel.z].every(fin)) return `${where}: ball not finite`;
  if (Math.abs(b.pos.x) > 80 || Math.abs(b.pos.z) > 60 || b.pos.y < -0.5 || b.pos.y > 80) return `${where}: ball out of stadium ${JSON.stringify(b.pos)}`;
  for (const p of s.players) {
    if (![p.pos.x, p.pos.z, p.vel.x, p.vel.z, p.stamina].every(fin)) return `${where}: player ${p.id} not finite`;
    if (!p.subbedOut && !p.redCarded && (Math.abs(p.pos.x) > 70 || Math.abs(p.pos.z) > 50)) return `${where}: player ${p.id} off the field ${JSON.stringify(p.pos)}`;
  }
  if (!fin(s.clockSeconds)) return `${where}: clock not finite`;
  if (s.homeScore < 0 || s.awayScore < 0) return `${where}: negative score`;
  if (s.replayBuffer.length > 2000) return `${where}: replay buffer ${s.replayBuffer.length}`;
  if (s.audioQueue.length > 16) return `${where}: audio queue ${s.audioQueue.length}`;
  if (s.commentary.length > 400) return `${where}: commentary ${s.commentary.length}`;
  if (s.events.length > 600) return `${where}: events ${s.events.length}`;
  const owners = s.players.filter((p) => p.hasBall);
  if (owners.length > 1) return `${where}: ${owners.length} players have the ball`;
  return null;
}

describe('engine stress', () => {
  it('plays many full matches with no NaN, stuck state, runaway growth or crash', () => {
    const N = envInt('STRESS_MATCHES', 120);
    const r = rng(20261228);
    // Per-tick cost histogram in 10 microsecond buckets (storing millions of samples would itself skew the heap figure).
    const BUCKET = 0.01;
    const hist = new Map<number, number>();
    let tickSum = 0, tickCount = 0, tickMax = 0;
    const heapAfterMatch: number[] = [];
    const failures: string[] = [];
    let goals = 0, aiOnlyGoals = 0, aiOnlyMatches = 0, draws = 0, maxGoals = 0, shootouts = 0, totalTicks = 0, maxTicksInMatch = 0;
    let maxCommentary = 0, maxEvents = 0, maxReplay = 0;
    let heapStart = 0;
    const t0 = performance.now();

    for (let m = 0; m < N; m++) {
      if (m === 5) { (globalThis as any).gc?.(); heapStart = process.memoryUsage().heapUsed; }
      const home = TEAMS[Math.floor(r() * TEAMS.length)];
      let away = TEAMS[Math.floor(r() * TEAMS.length)];
      if (away.id === home.id) away = TEAMS[(TEAMS.indexOf(home) + 1) % TEAMS.length];
      const human = m % 2 === 0;
      const settings: MatchSettings = {
        difficulty: DIFFS[m % DIFFS.length],
        halfLengthMinutes: [1, 2, 3][m % 3],
        timeOfDay: m % 2 ? 'day' : 'night',
        weather: WEATHERS[m % WEATHERS.length],
        stadiumId: 'metlife',
        camera: 'tele',
        extraTime: m % 4 === 1,
        penalties: m % 4 !== 3,
        controlSide: human ? (m % 4 === 0 ? 'home' : 'away') : 'spectate',
        assistLevel: (['assisted', 'semi', 'manual'] as const)[m % 3],
      } as MatchSettings;
      const s = createMatchState(home, away, settings, 1000 + m);
      // Frame-rate pattern for this match: 30, 60, 144 Hz or jittery with spikes.
      const pattern = m % 4;
      let input = createEmptyInput();
      let ticks = 0;
      // Upper bound: longest possible match (ET + shootout) at 144 Hz with generous slack.
      const budget = 200000;
      while (s.phase !== 'fulltime' && ticks < budget) {
        const dt = pattern === 0 ? 1 / 30 : pattern === 1 ? 1 / 60 : pattern === 2 ? 1 / 144 : (r() < 0.02 ? 0.25 : 1 / (40 + r() * 100));
        input = human ? randomInput(r, input) : createEmptyInput();
        // Break screens wait for the player: continue them like the UI's buttons do.
        const a = performance.now();
        stepMatch(s, dt, input);
        const ms = performance.now() - a;
        const bkt = Math.floor(ms / BUCKET);
        hist.set(bkt, (hist.get(bkt) ?? 0) + 1);
        tickSum += ms; tickCount++; if (ms > tickMax) tickMax = ms;
        ticks++;
        if (ticks % 25 === 0) {
          const err = checkState(s, `match ${m} (${home.id}-${away.id}) tick ${ticks} phase ${s.phase}`);
          if (err) { failures.push(err); break; }
        }
        // Break screens wait for the player's Continue button.
        if (s.phase === 'halftime' || s.phase === 'extra-time-break') startSecondHalf(s);
        if (s.phase === 'pre-match') s.phase = 'kickoff';
      }
      if (s.phase !== 'fulltime' && !failures.length) failures.push(`match ${m} (${home.id}-${away.id}) never ended: phase ${s.phase} after ${ticks} ticks, clock ${s.clockSeconds}`);
      const summary = buildMatchSummary(s);
      const g = s.homeScore + s.awayScore;
      goals += g;
      if (!human) { aiOnlyGoals += g; aiOnlyMatches++; }
      if (s.homeScore === s.awayScore) draws++;
      maxGoals = Math.max(maxGoals, g);
      if (summary.homePenScore !== undefined || s.penaltyShootout) shootouts++;
      if (summary.scorers.length !== g) failures.push(`match ${m}: ${summary.scorers.length} scorers for ${g} goals`);
      totalTicks += ticks;
      maxTicksInMatch = Math.max(maxTicksInMatch, ticks);
      maxCommentary = Math.max(maxCommentary, s.commentary.length);
      maxEvents = Math.max(maxEvents, s.events.length);
      maxReplay = Math.max(maxReplay, s.replayBuffer.length);
      if (m >= 5 && m % 10 === 5) { (globalThis as any).gc?.(); heapAfterMatch.push(process.memoryUsage().heapUsed); }
      if (failures.length > 10) break;
    }
    (globalThis as any).gc?.();
    const heapEnd = process.memoryUsage().heapUsed;
    const p99 = (() => {
      const target = tickCount * 0.99;
      let seen = 0;
      for (const k of [...hist.keys()].sort((a, b) => a - b)) { seen += hist.get(k)!; if (seen >= target) return (k + 1) * BUCKET; }
      return tickMax;
    })();
    report('matches', {
      matches: N,
      seconds: +((performance.now() - t0) / 1000).toFixed(1),
      ticks: totalTicks,
      maxTicksInMatch,
      tickMsAvg: +(tickSum / tickCount).toFixed(4),
      tickMsP99: +p99.toFixed(3),
      tickMsMax: +tickMax.toFixed(2),
      goalsPerMatch: +(goals / N).toFixed(2),
      goalsPerAiOnlyMatch: aiOnlyMatches ? +(aiOnlyGoals / aiOnlyMatches).toFixed(2) : null,
      drawsAfterPlay: draws,
      maxGoals,
      shootouts,
      maxCommentary,
      maxEvents,
      maxReplay,
      heapGrowthMB: heapStart ? +((heapEnd - heapStart) / 1048576).toFixed(1) : null,
      heapSamplesMB: heapAfterMatch.map((h) => +(h / 1048576).toFixed(1)),
      failures: failures.length,
    });
    expect(failures).toEqual([]);
    // 60 fps leaves ~16 ms per frame for everything; the engine should use a small slice of it.
    expect(p99).toBeLessThan(4);
    // Matches are independent: memory must not keep climbing from one match to the next.
    if (heapStart) expect((heapEnd - heapStart) / 1048576).toBeLessThan(50);
  });
});
