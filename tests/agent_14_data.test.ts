// Tester 14 — game data integrity: teams, formations, stadiums, constants, kits.
import { describe, it, expect, vi } from 'vitest';
import {
  TEAMS,
  NATIONAL_TEAMS,
  CLUB_TEAMS,
  getTeamById,
  cloneTeam,
  resolveMatchKits,
  colorDistance,
  areKitsClashing,
} from '../src/data/teams';
import { FORMATIONS, FORMATION_LIST, calculateTeamChemistry, getPositionPenalty } from '../src/data/formations';
import { STADIUMS, getStadiumById } from '../src/data/stadiums';
import { PITCH, PHYSICS, WEATHER_MODIFIERS, DIFFICULTY_CONFIG, MAX_SUBS } from '../src/game/constants';
import type { Difficulty, FormationId, KitColors, PlayerData, Position, SubPosition, Weather } from '../src/game/types';
import { createTournament } from '../src/modes/tournament';
import { createCareer } from '../src/modes/career';

const HEX = /^#[0-9a-fA-F]{6}$/;
const KIT_FIELDS: Array<keyof KitColors> = ['primary', 'secondary', 'shorts', 'socks', 'gkPrimary', 'gkSecondary', 'numberColor'];
const playerOf = (teamId: string, pid: string): PlayerData | undefined => getTeamById(teamId).players.find((p) => p.id === pid);

describe('teams: roster and identity', () => {
  it('has 32 national teams (World Cup) and 12 clubs with unique ids, names and 3-letter codes', () => {
    expect(TEAMS.length).toBe(44);
    expect(NATIONAL_TEAMS.length).toBe(32);
    expect(CLUB_TEAMS.length).toBe(12);
    expect(new Set(TEAMS.map((t) => t.id)).size).toBe(TEAMS.length);
    expect(new Set(TEAMS.map((t) => t.name)).size).toBe(TEAMS.length);
    expect(new Set(TEAMS.map((t) => t.shortName)).size).toBe(TEAMS.length);
    for (const t of TEAMS) expect(t.shortName).toMatch(/^[A-Z]{3}$/);
    // 2026 hosts must be present
    for (const host of ['usa', 'mex', 'can']) expect(NATIONAL_TEAMS.some((t) => t.id === host)).toBe(true);
  });

  it('player ids are unique across the whole database', () => {
    const ids = TEAMS.flatMap((t) => t.players.map((p) => p.id));
    expect(new Set(ids).size).toBe(ids.length);
  });

  it('every team has 18 players: XI of 11 + bench of 7, disjoint, all referencing real players', () => {
    for (const t of TEAMS) {
      const ids = new Set(t.players.map((p) => p.id));
      expect(t.players.length, t.id).toBe(18);
      expect(t.startingIds.length, t.id).toBe(11);
      expect(t.benchIds.length, t.id).toBe(7);
      expect(new Set([...t.startingIds, ...t.benchIds]).size, t.id).toBe(18);
      for (const id of [...t.startingIds, ...t.benchIds]) expect(ids.has(id), `${t.id} ${id}`).toBe(true);
    }
  });

  it('every starting XI has exactly one GK, in slot 0, and the bench carries a backup GK', () => {
    for (const t of TEAMS) {
      const xi = t.startingIds.map((id) => playerOf(t.id, id)!);
      expect(xi.filter((p) => p.position === 'GK').length, t.id).toBe(1);
      expect(xi[0].position, t.id).toBe('GK');
      const bench = t.benchIds.map((id) => playerOf(t.id, id)!);
      expect(bench.filter((p) => p.position === 'GK').length, t.id).toBe(1);
      expect(bench.filter((p) => p.position !== 'GK').length, t.id).toBeGreaterThanOrEqual(MAX_SUBS - 1);
    }
  });

  it('starters match the positions of their default formation slots', () => {
    for (const t of TEAMS) {
      const slots = FORMATIONS[t.defaultFormation].slots;
      t.startingIds.forEach((id, i) => {
        const p = playerOf(t.id, id)!;
        expect(p.position, `${t.id} slot ${i}`).toBe(slots[i].position);
      });
    }
  });

  it('shirt numbers are unique per squad, within 1-99, and the starting keeper wears 1', () => {
    for (const t of TEAMS) {
      const nums = t.players.map((p) => p.shirtNumber);
      expect(new Set(nums).size, t.id).toBe(nums.length);
      for (const n of nums) expect(Number.isInteger(n) && n >= 1 && n <= 99, `${t.id} #${n}`).toBe(true);
      expect(playerOf(t.id, t.startingIds[0])!.shirtNumber, t.id).toBe(1);
    }
  });

  it('captain and set-piece takers exist in the starting XI; penalty/free-kick/corner takers are outfielders', () => {
    for (const t of TEAMS) {
      for (const key of ['captainId', 'penaltyTakerId', 'freeKickTakerId', 'cornerTakerId'] as const) {
        expect(t.startingIds.includes(t[key]), `${t.id} ${key}`).toBe(true);
      }
      for (const key of ['penaltyTakerId', 'freeKickTakerId', 'cornerTakerId'] as const) {
        expect(playerOf(t.id, t[key])!.position, `${t.id} ${key}`).not.toBe('GK');
      }
    }
  });

  it('player attributes and meta fields are sane (integers in range, no NaN)', () => {
    for (const t of TEAMS) {
      for (const p of t.players) {
        const tag = `${t.id} ${p.name}`;
        const a = p.attributes;
        for (const k of ['pace', 'shooting', 'passing', 'dribbling', 'defending', 'physical'] as const) {
          expect(Number.isInteger(a[k]) && a[k] >= 1 && a[k] <= 99, `${tag} ${k}=${a[k]}`).toBe(true);
        }
        if (p.position === 'GK') {
          for (const k of ['gkReflex', 'gkDiving', 'gkHandling'] as const) {
            expect(Number.isInteger(a[k]) && a[k]! >= 1 && a[k]! <= 99, `${tag} ${k}`).toBe(true);
          }
        }
        expect(Number.isInteger(p.ovr) && p.ovr >= 40 && p.ovr <= 99, tag).toBe(true);
        expect(p.potential, tag).toBeGreaterThanOrEqual(p.ovr);
        expect(p.potential, tag).toBeLessThanOrEqual(99);
        expect(p.age >= 16 && p.age <= 42, tag).toBe(true);
        expect(p.weakFoot >= 1 && p.weakFoot <= 5, tag).toBe(true);
        expect(p.skillMoves >= 1 && p.skillMoves <= 5, tag).toBe(true);
        expect(['L', 'R']).toContain(p.preferredFoot);
        expect(p.fitness >= 0 && p.fitness <= 100, tag).toBe(true);
        expect(p.morale >= 0 && p.morale <= 100, tag).toBe(true);
        expect(Number.isFinite(p.value) && p.value > 0, tag).toBe(true);
        expect(Number.isFinite(p.wage) && p.wage > 0, tag).toBe(true);
        expect(p.name.trim().length, tag).toBeGreaterThan(0);
      }
    }
  });

  it('team ratings, budget and default tactics are consistent', () => {
    for (const t of TEAMS) {
      for (const v of [t.ovr, t.attack, t.midfield, t.defense]) expect(Number.isFinite(v) && v >= 40 && v <= 99, t.id).toBe(true);
      expect(t.budget, t.id).toBeGreaterThan(0);
      expect(FORMATIONS[t.defaultFormation], t.id).toBeDefined();
      expect(t.defaultTactics.formation, t.id).toBe(t.defaultFormation);
      for (const k of ['pressing', 'lineHeight', 'width'] as const) {
        expect(t.defaultTactics[k] >= 0 && t.defaultTactics[k] <= 100, `${t.id} ${k}`).toBe(true);
      }
      expect(['low-block', 'balanced', 'high-press']).toContain(t.defaultTactics.defensiveStyle);
      expect(['possession', 'balanced', 'counter', 'wing-play']).toContain(t.defaultTactics.attackingStyle);
    }
  });

  it('all kit colours are valid 6-digit hex strings', () => {
    for (const t of TEAMS) {
      for (const kit of [t.homeKit, t.awayKit]) for (const f of KIT_FIELDS) expect(kit[f], `${t.id} ${f}`).toMatch(HEX);
    }
  });

  it('team data is deterministic (same ids/names on every load, so saves keep matching)', async () => {
    vi.resetModules();
    const again = await import('../src/data/teams');
    expect(again.TEAMS).not.toBe(TEAMS);
    expect(JSON.stringify(again.TEAMS)).toBe(JSON.stringify(TEAMS));
  });

  it('regression: no two players in the same squad share a name (star names collide with generated names)', () => {
    const dups: string[] = [];
    for (const t of TEAMS) {
      const seen = new Map<string, PlayerData>();
      for (const p of t.players) {
        const prev = seen.get(p.name);
        if (prev) dups.push(`${t.id}: "${p.name}" is both ${prev.subPosition} #${prev.shirtNumber} and ${p.subPosition} #${p.shirtNumber}`);
        seen.set(p.name, p);
      }
    }
    expect(dups).toEqual([]);
  });

  it('regression: different teams do not field identical rosters of names (shared DEFAULT name pool)', () => {
    const clones: string[] = [];
    for (let i = 0; i < TEAMS.length; i++) {
      for (let j = i + 1; j < TEAMS.length; j++) {
        const a = new Set(TEAMS[i].players.map((p) => p.name));
        const overlap = TEAMS[j].players.filter((p) => a.has(p.name)).length;
        if (overlap >= 9) clones.push(`${TEAMS[i].id}/${TEAMS[j].id}:${overlap}`);
      }
    }
    expect(clones).toEqual([]);
  });
});

describe('teams: lookup helpers', () => {
  it('getTeamById finds every team by its own id', () => {
    for (const t of TEAMS) expect(getTeamById(t.id)).toBe(t);
  });

  it('getTeamById with an unknown id falls back to a valid team instead of crashing', () => {
    for (const bad of ['', 'zzz', 'ARG', '__proto__', 'constructor']) {
      const t = getTeamById(bad);
      expect(t).toBeDefined();
      expect(t.players.length).toBe(18);
    }
  });

  it('cloneTeam is a deep copy: mutating the clone never corrupts the master database', () => {
    const before = JSON.stringify(getTeamById('mad'));
    const c = cloneTeam(getTeamById('mad'));
    c.players[0].ovr = 1;
    c.players[0].attributes.pace = 1;
    c.startingIds.reverse();
    c.homeKit.primary = '#000000';
    c.defaultTactics.pressing = 0;
    expect(JSON.stringify(getTeamById('mad'))).toBe(before);
  });

  it('team ids hard-coded in the app (App/KickOff/Career/Tournament/SquadBuilder defaults) exist', () => {
    for (const id of ['arg', 'fra', 'bra', 'esp']) expect(NATIONAL_TEAMS.some((t) => t.id === id), id).toBe(true);
    expect(CLUB_TEAMS.some((t) => t.id === 'mad')).toBe(true);
  });
});

describe('teams: consistency with tournament and career modes', () => {
  it('every national team can start a 16- and 32-team World Cup with unique teams, 4 per group, user included', () => {
    for (const t of NATIONAL_TEAMS) {
      for (const format of [16, 32] as const) {
        const tour = createTournament(t.id, format, 1234);
        const all = Object.values(tour.groups).flat();
        expect(Object.keys(tour.groups).length, `${t.id}/${format}`).toBe(format / 4);
        for (const g of Object.values(tour.groups)) expect(g.length).toBe(4);
        expect(new Set(all).size, `${t.id}/${format}`).toBe(format);
        expect(all).toContain(t.id);
        for (const id of all) expect(getTeamById(id).id).toBe(id);
        expect(tour.matches.filter((m) => m.stage === 'group').length).toBe((format / 4) * 6);
      }
    }
  });

  it('every club can start a career with a 10-team league of distinct real clubs', () => {
    for (const t of CLUB_TEAMS) {
      const c = createCareer(t.id, 'QA');
      expect(c.leagueTeamIds.length).toBe(10);
      expect(new Set(c.leagueTeamIds).size).toBe(10);
      expect(c.leagueTeamIds).toContain(t.id);
      for (const id of c.leagueTeamIds) {
        expect(CLUB_TEAMS.some((x) => x.id === id)).toBe(true);
        expect(c.customTeams[id].id).toBe(id);
      }
    }
  });
});

describe('kits: match kit resolution over every pairing', () => {
  const pairs: Array<[string, string, boolean]> = [];
  for (const cb of [false, true]) for (const h of TEAMS) for (const a of TEAMS) if (h.id !== a.id) pairs.push([h.id, a.id, cb]);

  it('outfield kits never clash after resolution (normal and colour-blind modes)', () => {
    const bad: string[] = [];
    for (const [h, a, cb] of pairs) {
      const { homeKit, awayKit } = resolveMatchKits(getTeamById(h), getTeamById(a), cb);
      if (areKitsClashing(homeKit, awayKit, cb)) bad.push(`${cb ? 'cb:' : ''}${h}-${a}`);
    }
    expect(bad).toEqual([]);
  });

  it('resolveMatchKits does not mutate the master team kits', () => {
    const before = JSON.stringify(TEAMS.map((t) => [t.homeKit, t.awayKit]));
    for (const [h, a, cb] of pairs.slice(0, 400)) resolveMatchKits(getTeamById(h), getTeamById(a), cb);
    expect(JSON.stringify(TEAMS.map((t) => [t.homeKit, t.awayKit]))).toBe(before);
  });

  it('regression: each keeper kit stays distinguishable from BOTH outfield kits after resolution (replacement GK colour is never re-checked)', () => {
    // resolveMatchKits itself treats < 95 as a GK/outfield clash.
    const bad: string[] = [];
    for (const [h, a, cb] of pairs) {
      const { homeKit: H, awayKit: A } = resolveMatchKits(getTeamById(h), getTeamById(a), cb);
      for (const [side, gk] of [['homeGK', H.gkPrimary], ['awayGK', A.gkPrimary]] as const) {
        const d = Math.min(colorDistance(gk, H.primary), colorDistance(gk, A.primary));
        if (d < 95) bad.push(`${cb ? 'cb:' : ''}${h}-${a} ${side} ${gk} vs ${H.primary}/${A.primary} d=${Math.round(d)}`);
      }
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });

  it('regression: the two goalkeepers are distinguishable from each other (Law 4)', () => {
    const bad: string[] = [];
    for (const [h, a, cb] of pairs) {
      if (cb) continue;
      const { homeKit: H, awayKit: A } = resolveMatchKits(getTeamById(h), getTeamById(a), cb);
      const d = colorDistance(H.gkPrimary, A.gkPrimary);
      if (d < 40) bad.push(`${h}-${a} ${H.gkPrimary}/${A.gkPrimary} d=${Math.round(d)}`);
    }
    expect(bad.slice(0, 10)).toEqual([]);
  });
});

describe('formations', () => {
  const ids = Object.keys(FORMATIONS) as FormationId[];
  const LEFT: SubPosition[] = ['LB', 'LW'];
  const RIGHT: SubPosition[] = ['RB', 'RW'];
  const MIRROR: Partial<Record<SubPosition, SubPosition>> = { LB: 'RB', RB: 'LB', LW: 'RW', RW: 'LW' };

  it('FORMATION_LIST and FORMATIONS agree', () => {
    expect([...FORMATION_LIST].sort()).toEqual([...ids].sort());
    expect(new Set(FORMATION_LIST).size).toBe(FORMATION_LIST.length);
  });

  it('every formation has 11 indexed slots with exactly one GK at index 0', () => {
    for (const id of ids) {
      const s = FORMATIONS[id].slots;
      expect(s.length, id).toBe(11);
      s.forEach((slot, i) => expect(slot.slotIndex, id).toBe(i));
      expect(s.filter((x) => x.position === 'GK').length, id).toBe(1);
      expect(s[0].position).toBe('GK');
      expect(s[0].subPosition).toBe('GK');
      for (const slot of s.slice(1)) expect(slot.subPosition, id).not.toBe('GK');
    }
  });

  it('line counts match the formation name (first digit defenders, last digit forwards)', () => {
    for (const id of ids) {
      const parts = id.split('-').map(Number);
      const count = (p: Position) => FORMATIONS[id].slots.filter((s) => s.position === p).length;
      expect(count('DEF'), id).toBe(parts[0]);
      expect(count('FWD'), id).toBe(parts[parts.length - 1]);
      expect(count('MID'), id).toBe(parts.slice(1, -1).reduce((a, b) => a + b, 0));
    }
  });

  it('slots lie inside the pitch, keeper deepest, lines ordered DEF < MID < FWD, no overlapping slots', () => {
    for (const id of ids) {
      const s = FORMATIONS[id].slots;
      for (const slot of s) {
        expect(Math.abs(slot.x) < 1 && Math.abs(slot.z) < 1, `${id} ${slot.slotIndex}`).toBe(true);
        // world anchor used by the engine stays on the pitch
        expect(Math.abs(slot.x * PITCH.HALF_LENGTH * 0.88)).toBeLessThan(PITCH.HALF_LENGTH);
      }
      for (const slot of s.slice(1)) expect(slot.x, id).toBeGreaterThan(s[0].x);
      const avgX = (p: Position) => {
        const xs = s.filter((x) => x.position === p).map((x) => x.x);
        return xs.reduce((a, b) => a + b, 0) / xs.length;
      };
      expect(avgX('DEF'), id).toBeLessThan(avgX('MID'));
      expect(avgX('MID'), id).toBeLessThan(avgX('FWD'));
      for (const fwd of s.filter((x) => x.position === 'FWD')) expect(fwd.x, id).toBeGreaterThan(0);
      for (let i = 0; i < s.length; i++)
        for (let j = i + 1; j < s.length; j++) expect(Math.hypot(s[i].x - s[j].x, s[i].z - s[j].z), `${id} ${i}/${j}`).toBeGreaterThan(0.1);
    }
  });

  it('left/right sub-positions are on the correct flank and each formation is left-right symmetric', () => {
    for (const id of ids) {
      const s = FORMATIONS[id].slots;
      for (const slot of s) {
        if (LEFT.includes(slot.subPosition)) expect(slot.z, `${id} ${slot.subPosition}`).toBeLessThan(0);
        if (RIGHT.includes(slot.subPosition)) expect(slot.z, `${id} ${slot.subPosition}`).toBeGreaterThan(0);
      }
      for (const slot of s) {
        const want = MIRROR[slot.subPosition] ?? slot.subPosition;
        const mirror = s.find((o) => Math.abs(o.x - slot.x) < 1e-9 && Math.abs(o.z + slot.z) < 1e-9 && o.subPosition === want);
        expect(mirror, `${id} slot ${slot.slotIndex}`).toBeDefined();
      }
    }
  });

  it('calculateTeamChemistry gives finite in-range numbers for every team in every formation', () => {
    for (const t of TEAMS) {
      const xi = t.startingIds.map((id) => playerOf(t.id, id)!);
      for (const f of ids) {
        const r = calculateTeamChemistry(xi, f);
        expect(r.chemistry >= 0 && r.chemistry <= 100, `${t.id} ${f}`).toBe(true);
        expect(r.effectiveOvr >= 40 && r.effectiveOvr <= 99).toBe(true);
        expect(r.slotRatings.length).toBe(11);
      }
      // own default formation gives the best (or equal best) chemistry
      const own = calculateTeamChemistry(xi, t.defaultFormation).chemistry;
      for (const f of ids) expect(own, `${t.id} vs ${f}`).toBeGreaterThanOrEqual(calculateTeamChemistry(xi, f).chemistry);
    }
    const empty = calculateTeamChemistry([], '4-3-3');
    expect(Number.isNaN(empty.chemistry) || Number.isNaN(empty.effectiveOvr)).toBe(false);
  });

  it('position penalties: none for the right position, heavy for keeper/outfield swaps', () => {
    const P: Position[] = ['GK', 'DEF', 'MID', 'FWD'];
    for (const p of P) expect(getPositionPenalty(p, p)).toBe(0);
    for (const p of ['DEF', 'MID', 'FWD'] as Position[]) {
      expect(getPositionPenalty('GK', p)).toBeLessThan(getPositionPenalty('DEF', 'FWD'));
      expect(getPositionPenalty(p, 'GK')).toBeLessThan(getPositionPenalty('DEF', 'FWD'));
    }
    expect(getPositionPenalty('DEF', 'MID')).toBeGreaterThan(getPositionPenalty('DEF', 'FWD'));
  });
});

describe('stadiums', () => {
  it('unique ids, the app default "metlife" exists, valid data', () => {
    expect(STADIUMS.length).toBeGreaterThan(0);
    expect(new Set(STADIUMS.map((s) => s.id)).size).toBe(STADIUMS.length);
    expect(STADIUMS.some((s) => s.id === 'metlife')).toBe(true);
    for (const s of STADIUMS) {
      expect(Number.isInteger(s.capacity) && s.capacity > 0, s.id).toBe(true);
      expect(['open', 'canopy', 'dome']).toContain(s.roofStyle);
      for (const c of [s.turfPrimary, s.turfSecondary, s.seatPrimary, s.seatSecondary, s.ribbonColor, s.accentColor]) expect(c, s.id).toMatch(HEX);
      expect(s.name.length && s.city.length && s.country.length).toBeTruthy();
    }
  });

  it('getStadiumById finds each stadium and falls back to a valid one for unknown ids', () => {
    for (const s of STADIUMS) expect(getStadiumById(s.id)).toBe(s);
    for (const bad of ['', 'nope', 'METLIFE']) expect(STADIUMS).toContain(getStadiumById(bad));
  });
});

describe('constants', () => {
  it('pitch dimensions are self-consistent and follow the Laws of the Game', () => {
    expect(PITCH.HALF_LENGTH * 2).toBeCloseTo(PITCH.LENGTH);
    expect(PITCH.HALF_WIDTH * 2).toBeCloseTo(PITCH.WIDTH);
    expect(PITCH.GOAL_HALF_WIDTH * 2).toBeCloseTo(PITCH.GOAL_WIDTH);
    expect(PITCH.GOAL_HALF_WIDTH).toBeLessThan(PITCH.SIX_YARD_HALF_WIDTH);
    expect(PITCH.SIX_YARD_HALF_WIDTH).toBeLessThan(PITCH.PENALTY_BOX_HALF_WIDTH);
    expect(PITCH.PENALTY_BOX_HALF_WIDTH).toBeLessThan(PITCH.HALF_WIDTH);
    expect(PITCH.SIX_YARD_DEPTH).toBeLessThan(PITCH.PENALTY_SPOT_DIST);
    expect(PITCH.PENALTY_SPOT_DIST).toBeLessThan(PITCH.PENALTY_BOX_DEPTH);
    expect(PITCH.PENALTY_BOX_DEPTH + PITCH.CENTER_CIRCLE_RADIUS).toBeLessThan(PITCH.HALF_LENGTH);
    expect(PITCH.CENTER_CIRCLE_RADIUS).toBeCloseTo(PITCH.FREE_KICK_WALL_DIST);
    expect(PITCH.GOAL_HEIGHT).toBeCloseTo(2.44);
    expect(PITCH.GOAL_WIDTH).toBeCloseTo(7.32);
  });

  it('physics constants are positive and finite', () => {
    for (const [k, v] of Object.entries(PHYSICS)) expect(Number.isFinite(v) && v > 0, k).toBe(true);
    expect(PHYSICS.BOUNCE_RESTITUTION).toBeLessThan(1);
    expect(PHYSICS.GK_CATCH_REACH).toBeLessThan(PHYSICS.GK_DIVE_REACH);
    expect(PHYSICS.TACKLE_REACH).toBeLessThan(PHYSICS.SLIDE_REACH);
  });

  it('weather and difficulty tables cover every option; difficulty gets harder monotonically', () => {
    const weathers: Weather[] = ['clear', 'rain', 'snow'];
    for (const w of weathers) {
      expect(WEATHER_MODIFIERS[w], w).toBeDefined();
      for (const v of Object.values(WEATHER_MODIFIERS[w])) expect(Number.isFinite(v) && v > 0).toBe(true);
    }
    const order: Difficulty[] = ['amateur', 'semi-pro', 'professional', 'world-class', 'legendary'];
    for (const d of order) expect(DIFFICULTY_CONFIG[d], d).toBeDefined();
    for (let i = 1; i < order.length; i++) {
      const a = DIFFICULTY_CONFIG[order[i - 1]];
      const b = DIFFICULTY_CONFIG[order[i]];
      expect(b.aiReaction).toBeLessThan(a.aiReaction);
      expect(b.aiAccuracy).toBeGreaterThan(a.aiAccuracy);
      expect(b.passErrorDeg).toBeLessThan(a.passErrorDeg);
      expect(b.shotErrorDeg).toBeLessThan(a.shotErrorDeg);
      expect(b.gkReflexMult).toBeGreaterThan(a.gkReflexMult);
    }
    for (const d of order) {
      const c = DIFFICULTY_CONFIG[d];
      for (const k of ['aiAccuracy', 'aiPressAggression', 'tackleCleanChance'] as const) expect(c[k] >= 0 && c[k] <= 1, `${d} ${k}`).toBe(true);
    }
  });

  it('MAX_SUBS fits within a 7-man bench', () => {
    expect(MAX_SUBS).toBeGreaterThan(0);
    expect(MAX_SUBS).toBeLessThanOrEqual(7);
  });
});
