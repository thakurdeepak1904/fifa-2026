import { describe, expect, it } from 'vitest';
import {
  buildMatchSummary,
  checkShootoutWinner,
  createEmptyInput,
  createMatchState,
  createPenaltyShootoutState,
  finalizeMatch,
  launchPenaltyKick,
  startPenaltyShootout,
  startSecondHalf,
  stepMatch,
} from '../src/game/engine';
import { PITCH } from '../src/game/constants';
import { ControlInput, MatchSettings, MatchState, PenaltyKickRecord, PenaltyShootoutState, Weather } from '../src/game/types';
import { cloneTeam, getTeamById } from '../src/data/teams';

const DT = 1 / 60;

function makeSettings(overrides: Partial<MatchSettings> = {}): MatchSettings {
  return {
    difficulty: 'professional',
    halfLengthMinutes: 1,
    timeOfDay: 'day',
    weather: 'clear',
    stadiumId: 'metlife',
    camera: 'tele',
    extraTime: true,
    penalties: true,
    controlSide: 'spectate',
    ...overrides,
  };
}

function makeMatch(settingsOverrides: Partial<MatchSettings> = {}, seed = 909090, homeId = 'arg', awayId = 'fra'): MatchState {
  return createMatchState(cloneTeam(getTeamById(homeId)), cloneTeam(getTeamById(awayId)), makeSettings(settingsOverrides), seed);
}

function input(overrides: Partial<ControlInput> = {}): ControlInput {
  return { ...createEmptyInput(), ...overrides };
}

/** Put the match in live play with the clock past the end of the current period and tick once. */
function endCurrentPeriod(state: MatchState): void {
  state.phase = 'live';
  state.setPiece = null;
  state.clockSeconds = 200 * 60;
  stepMatch(state, DT, createEmptyInput());
}

/** Move to the given period as if the previous periods had been played. */
function goToSecondHalf(state: MatchState): void {
  endCurrentPeriod(state); // end of 1st half
  expect(state.phase).toBe('halftime');
  startSecondHalf(state);
  expect(state.period).toBe(2);
}

/** Run a shootout to completion; returns number of ticks. */
function runShootout(state: MatchState, maxSeconds = 400, inp: (s: MatchState) => ControlInput = () => createEmptyInput()): number {
  let ticks = 0;
  while (state.phase === 'penalty-shootout' && ticks < maxSeconds * 60) {
    stepMatch(state, DT, inp(state));
    ticks += 1;
  }
  return ticks;
}

/** Independent reference: is the shootout decided after these kicks (kicks in order)? */
function referenceDecided(kicks: PenaltyKickRecord[]): 'home' | 'away' | null {
  let hT = 0, aT = 0, hS = 0, aS = 0;
  for (const k of kicks) {
    if (k.team === 'home') { hT++; if (k.scored) hS++; } else { aT++; if (k.scored) aS++; }
  }
  if (hT <= 5 && aT <= 5) {
    if (hS + (5 - hT) < aS) return 'away';
    if (aS + (5 - aT) < hS) return 'home';
    return null;
  }
  if (hT === aT && hS !== aS) return hS > aS ? 'home' : 'away';
  return null;
}

function penWith(kicks: Array<['home' | 'away', boolean]>): PenaltyShootoutState {
  const st = makeMatch();
  const pen = createPenaltyShootoutState(st.homeTeam, st.awayTeam);
  kicks.forEach(([team, scored], i) => {
    pen.kicks.push({ team, scored, playerId: `p${i}`, playerName: `P${i}`, round: Math.floor(i / 2) + 1 });
    if (scored) {
      if (team === 'home') pen.homeScore++;
      else pen.awayScore++;
    }
  });
  return pen;
}

/** Alternate kicks H, A, H, A... given scored flags per kick. */
function alt(flags: boolean[]): Array<['home' | 'away', boolean]> {
  return flags.map((f, i) => [i % 2 === 0 ? 'home' : 'away', f]);
}

/** Launch one shootout kick with given parameters and step until the result is in. */
function shootOnce(state: MatchState, aimX: number, aimY: number, power: number, keeperDive: -1 | 0 | 1) {
  const pen = state.penaltyShootout!;
  pen.aimX = aimX;
  pen.aimY = aimY;
  pen.power = power;
  pen.keeperDive = keeperDive;
  pen.lastResult = null;
  launchPenaltyKick(state, pen);
  let crossedLineInsideGoal = false;
  let prevX = state.ball.pos.x;
  for (let i = 0; i < 120 && pen.phase === 'shooting'; i++) {
    stepMatch(state, DT, createEmptyInput());
    const b = state.ball.pos;
    if (
      prevX < PITCH.HALF_LENGTH + PITCH.BALL_RADIUS &&
      b.x >= PITCH.HALF_LENGTH + PITCH.BALL_RADIUS &&
      Math.abs(b.z) < PITCH.GOAL_HALF_WIDTH - PITCH.POST_RADIUS &&
      b.y < PITCH.GOAL_HEIGHT - PITCH.POST_RADIUS
    ) {
      crossedLineInsideGoal = true;
    }
    prevX = b.x;
  }
  return { result: pen.lastResult, crossedLineInsideGoal, ball: { ...state.ball.pos } };
}

// ---------------------------------------------------------------------------

describe('end of regulation / extra time flow', () => {
  it('draw at 90 with extra time on goes to the extra-time break (not straight to fulltime)', () => {
    const st = makeMatch({ extraTime: true, penalties: true });
    goToSecondHalf(st);
    st.homeScore = 1;
    st.awayScore = 1;
    endCurrentPeriod(st);
    expect(st.phase).toBe('extra-time-break');
    expect(st.winner).toBeNull();
    expect(st.penaltyShootout).toBeNull();
    // Engine waits on the break (UI button) – stepping does nothing
    for (let i = 0; i < 600; i++) stepMatch(st, DT, createEmptyInput());
    expect(st.phase).toBe('extra-time-break');
  });

  it('extra time: two periods 90→105→120 with ends switched, then penalties if still level', () => {
    const st = makeMatch({ extraTime: true, penalties: true });
    goToSecondHalf(st);
    const dir2 = st.homeAttackDir;
    st.homeScore = 2;
    st.awayScore = 2;
    endCurrentPeriod(st);
    startSecondHalf(st);
    expect(st.period).toBe(3);
    expect(st.clockSeconds).toBe(90 * 60);
    expect(st.homeAttackDir).toBe(-dir2);
    expect(st.phase).toBe('kickoff');
    const dir3 = st.homeAttackDir;

    endCurrentPeriod(st);
    expect(st.period).toBe(4);
    expect(st.clockSeconds).toBe(105 * 60);
    expect(st.homeAttackDir).toBe(-dir3);
    expect(st.phase).toBe('kickoff');

    endCurrentPeriod(st);
    expect(st.phase).toBe('penalty-shootout');
    expect(st.penaltyShootout).not.toBeNull();
    expect(st.penaltyShootout!.kicks).toHaveLength(0);
  });

  it('extra-time periods really last 15 match-minutes each when played normally', () => {
    const st = makeMatch({ extraTime: true, penalties: true, halfLengthMinutes: 1 }, 1234);
    goToSecondHalf(st);
    st.homeScore = 0;
    st.awayScore = 0;
    endCurrentPeriod(st);
    startSecondHalf(st);
    // Keep the score level and play real ticks until period changes
    let guard = 0;
    while (st.period === 3 && guard < 60 * 60) {
      st.homeScore = 0;
      st.awayScore = 0;
      if (st.phase === 'replay') st.phase = 'live';
      stepMatch(st, DT, createEmptyInput());
      guard++;
    }
    expect(st.period).toBe(4);
    // 15 match minutes at 1 real minute per 45 => 20 real seconds ≈ 1200 ticks (+ stoppage / dead time)
    expect(guard).toBeGreaterThan(15 * 60 * (60 / 2700) * 60 * 0.9);
    expect(st.clockSeconds).toBe(105 * 60);
  });

  it('winner in extra time ends the match with no shootout', () => {
    const st = makeMatch({ extraTime: true, penalties: true });
    goToSecondHalf(st);
    st.homeScore = 1;
    st.awayScore = 1;
    endCurrentPeriod(st);
    startSecondHalf(st);
    endCurrentPeriod(st); // -> period 4
    st.awayScore = 2; // away score in ET
    endCurrentPeriod(st);
    expect(st.phase).toBe('fulltime');
    expect(st.winner).toBe('away');
    expect(st.penaltyShootout).toBeNull();
    const sum = buildMatchSummary(st);
    expect(sum.winner).toBe('away');
    expect(sum.homePenScore).toBeUndefined();
    expect(sum.awayPenScore).toBeUndefined();
  });

  it('non-draw at 90 never goes to extra time', () => {
    const st = makeMatch({ extraTime: true, penalties: true });
    goToSecondHalf(st);
    st.homeScore = 3;
    st.awayScore = 1;
    endCurrentPeriod(st);
    expect(st.phase).toBe('fulltime');
    expect(st.winner).toBe('home');
    expect(st.period).toBe(2);
  });

  it('penalties without extra time: draw at 90 goes straight to the shootout', () => {
    const st = makeMatch({ extraTime: false, penalties: true });
    goToSecondHalf(st);
    endCurrentPeriod(st);
    expect(st.phase).toBe('penalty-shootout');
    expect(st.period).toBe(2);
  });

  it('neither ET nor penalties: draw is a draw', () => {
    const st = makeMatch({ extraTime: false, penalties: false });
    goToSecondHalf(st);
    st.homeScore = 2;
    st.awayScore = 2;
    endCurrentPeriod(st);
    expect(st.phase).toBe('fulltime');
    expect(st.winner).toBe('draw');
    expect(buildMatchSummary(st).winner).toBe('draw');
  });

  it('extra time without penalties: still level after 120 is a draw', () => {
    const st = makeMatch({ extraTime: true, penalties: false });
    goToSecondHalf(st);
    endCurrentPeriod(st);
    startSecondHalf(st);
    endCurrentPeriod(st);
    endCurrentPeriod(st);
    expect(st.phase).toBe('fulltime');
    expect(st.winner).toBe('draw');
    expect(st.penaltyShootout).toBeNull();
  });

  it('player stamina recovers a little at the extra-time break and never exceeds 100', () => {
    const st = makeMatch({ extraTime: true });
    goToSecondHalf(st);
    for (const p of st.players) p.stamina = 40;
    endCurrentPeriod(st);
    startSecondHalf(st);
    for (const p of st.players.filter((pl) => !pl.redCarded && !pl.subbedOut)) {
      expect(p.stamina).toBeGreaterThan(40);
      expect(p.stamina).toBeLessThanOrEqual(100);
    }
  });
});

describe('checkShootoutWinner rules', () => {
  it('no winner before anything is decided', () => {
    expect(checkShootoutWinner(penWith([]))).toBeNull();
    expect(checkShootoutWinner(penWith(alt([true, false, true])))).toBeNull();
  });

  it('early finish in best-of-5 when one side cannot catch up (3-0 after 3 each)', () => {
    expect(checkShootoutWinner(penWith(alt([true, false, true, false, true, false])))).toBe('home');
  });

  it('home 3-0 after home\'s 3rd but away still has 3 kicks: not yet decided', () => {
    expect(checkShootoutWinner(penWith(alt([true, false, true, false, true])))).toBeNull();
  });

  it('away wins early mid-round (home cannot catch up after its 4th kick)', () => {
    // H: miss miss miss ?  A: goal goal goal  -> after H4 miss: home 0 (+1 left), away 3
    expect(checkShootoutWinner(penWith(alt([false, true, false, true, false, true, false])))).toBe('away');
  });

  it('5-kick result decided only after both took 5', () => {
    const f = alt([true, true, true, true, true, true, true, true, false, true]);
    expect(checkShootoutWinner(penWith(f.slice(0, 9)))).toBeNull(); // 4-4 after H5 miss, away has a kick
    expect(checkShootoutWinner(penWith(f))).toBe('away');
  });

  it('sudden death: no decision after home\'s 6th, decided after away\'s 6th', () => {
    const base = alt(Array(10).fill(true)); // 5-5
    expect(checkShootoutWinner(penWith(base))).toBeNull();
    expect(checkShootoutWinner(penWith([...base, ['home', true]]))).toBeNull();
    expect(checkShootoutWinner(penWith([...base, ['home', false]]))).toBeNull();
    expect(checkShootoutWinner(penWith([...base, ['home', true], ['away', false]]))).toBe('home');
    expect(checkShootoutWinner(penWith([...base, ['home', false], ['away', true]]))).toBe('away');
    expect(checkShootoutWinner(penWith([...base, ['home', true], ['away', true]]))).toBeNull();
  });

  it('agrees with an independent reference on many random kick sequences', () => {
    let s = 42;
    const r = () => ((s = (s * 1103515245 + 12345) >>> 0) / 4294967296);
    for (let n = 0; n < 500; n++) {
      const len = Math.floor(r() * 24);
      const flags = Array.from({ length: len }, () => r() < 0.7);
      const seq = alt(flags);
      // Walk the sequence and stop at first decision like the game does
      for (let i = 1; i <= seq.length; i++) {
        const pen = penWith(seq.slice(0, i));
        const ref = referenceDecided(pen.kicks);
        expect(checkShootoutWinner(pen)).toBe(ref);
        if (ref) break;
      }
    }
  });
});

describe('full AI shootouts (spectate)', () => {
  it('always terminate with a valid winner and consistent records across many seeds', () => {
    for (let seed = 1; seed <= 40; seed++) {
      const st = makeMatch({ extraTime: false, penalties: true }, seed * 7919);
      st.homeScore = 1;
      st.awayScore = 1;
      startPenaltyShootout(st);
      runShootout(st);
      const pen = st.penaltyShootout!;
      expect(st.phase).toBe('fulltime');
      expect(pen.phase).toBe('done');
      expect(pen.winner).not.toBeNull();
      expect(st.winner).toBe(pen.winner);
      expect(pen.homeScore).not.toBe(pen.awayScore);
      expect(pen.winner).toBe(pen.homeScore > pen.awayScore ? 'home' : 'away');
      // scores equal recorded kicks
      expect(pen.kicks.filter((k) => k.team === 'home' && k.scored).length).toBe(pen.homeScore);
      expect(pen.kicks.filter((k) => k.team === 'away' && k.scored).length).toBe(pen.awayScore);
      // alternate H, A, H, A
      pen.kicks.forEach((k, i) => expect(k.team).toBe(i % 2 === 0 ? 'home' : 'away'));
      // ends exactly when first decided
      for (let i = 1; i < pen.kicks.length; i++) expect(referenceDecided(pen.kicks.slice(0, i))).toBeNull();
      expect(referenceDecided(pen.kicks)).toBe(pen.winner);
      // every kick has a real taker
      for (const k of pen.kicks) {
        expect(k.playerId).not.toBe('');
        expect(st.players.some((p) => p.id === k.playerId && p.team === k.team)).toBe(true);
      }
      // regulation score unchanged, summary carries pens
      expect(st.homeScore).toBe(1);
      expect(st.awayScore).toBe(1);
      const sum = buildMatchSummary(st);
      expect(sum.homeScore).toBe(1);
      expect(sum.awayScore).toBe(1);
      expect(sum.homePenScore).toBe(pen.homeScore);
      expect(sum.awayPenScore).toBe(pen.awayScore);
      expect(sum.winner).toBe(pen.winner);
      // no NaN anywhere in ball state
      for (const v of [st.ball.pos.x, st.ball.pos.y, st.ball.pos.z]) expect(Number.isFinite(v)).toBe(true);
    }
  });

  it('a taker does not kick twice before every team-mate has kicked (long sudden death)', () => {
    // Force a long sudden death by making every kick score: hack with a goal-only aim each turn.
    const st = makeMatch({ penalties: true, extraTime: false }, 777);
    startPenaltyShootout(st);
    const pen = st.penaltyShootout!;
    let ticks = 0;
    while (pen.kicks.length < 22 && ticks < 60 * 400) {
      if (pen.phase === 'aiming') {
        // deterministic unsaveable shot
        pen.aimX = 0.55; pen.aimY = 0.4; pen.power = 0.7; pen.keeperDive = -1; pen.lastResult = null;
        launchPenaltyKick(st, pen);
      }
      stepMatch(st, DT, createEmptyInput());
      ticks++;
    }
    expect(pen.kicks.length).toBeGreaterThanOrEqual(22);
    for (const side of ['home', 'away'] as const) {
      const ids = pen.kicks.filter((k) => k.team === side).slice(0, 11).map((k) => k.playerId);
      expect(new Set(ids).size).toBe(11);
    }
    expect(st.phase).toBe('penalty-shootout'); // all scored -> still level
  });

  it('shootout works after red cards (fewer players) without crashing', () => {
    const st = makeMatch({ penalties: true }, 31337);
    const homeOut = st.players.filter((p) => p.team === 'home').slice(3, 7);
    for (const p of homeOut) p.redCarded = true;
    startPenaltyShootout(st);
    runShootout(st);
    expect(st.phase).toBe('fulltime');
    for (const k of st.penaltyShootout!.kicks) {
      expect(homeOut.some((p) => p.id === k.playerId)).toBe(false);
    }
  });

  it('clean on-target shots away from the keeper score in every weather', () => {
    const weathers: Weather[] = ['clear', 'rain', 'snow'];
    for (const w of weathers) {
      for (const power of [0.35, 0.6, 0.88]) {
        for (const aimX of [-0.6, 0.6]) {
          const st = makeMatch({ weather: w, penalties: true });
          startPenaltyShootout(st);
          const r = shootOnce(st, aimX, 0.35, power, aimX > 0 ? -1 : 1);
          expect(r.result, `${w} p=${power} x=${aimX}`).toBe('goal');
        }
      }
    }
  });

  it('a shot far wide is recorded as a miss and does not count', () => {
    const st = makeMatch({ penalties: true });
    startPenaltyShootout(st);
    const r = shootOnce(st, 1, 0.3, 0.7, 0);
    expect(r.result === 'wide' || r.result === 'post').toBe(true);
    expect(st.penaltyShootout!.homeScore).toBe(0);
  });

  it('a shot well over the bar is a miss', () => {
    const st = makeMatch({ penalties: true });
    startPenaltyShootout(st);
    const pen = st.penaltyShootout!;
    const r = shootOnce(st, 0.2, 0.95, 1.0, -1);
    // 0.95 * (2.44+0.35) = 2.65m > crossbar
    if (r.ball.y > PITCH.GOAL_HEIGHT) expect(pen.homeScore).toBe(0);
  });

  it('a shot straight at a keeper who stays in the middle is saved', () => {
    const st = makeMatch({ penalties: true });
    startPenaltyShootout(st);
    const r = shootOnce(st, 0.05, 0.3, 0.6, 0);
    expect(r.result).toBe('saved');
    expect(st.penaltyShootout!.homeScore).toBe(0);
  });

  it('BUG: a shot that hits the inside of the post and crosses the line is a goal (post-and-in)', () => {
    const st = makeMatch({ penalties: true });
    startPenaltyShootout(st);
    const r = shootOnce(st, 0.83, 0.3, 0.7, -1);
    // Sanity: the ball really ended up over the line inside the goal frame
    expect(r.crossedLineInsideGoal).toBe(true);
    expect(r.ball.x).toBeGreaterThan(PITCH.HALF_LENGTH);
    expect(Math.abs(r.ball.z)).toBeLessThan(PITCH.GOAL_HALF_WIDTH - 0.2);
    // Laws of the Game: post-and-in is a goal
    expect(r.result).toBe('goal');
    expect(st.penaltyShootout!.homeScore).toBe(1);
  });
});

describe('human shooting and saving', () => {
  it('human shooter: the game waits for the player, then the kick goes on release', () => {
    const st = makeMatch({ controlSide: 'home', penalties: true });
    startPenaltyShootout(st);
    const pen = st.penaltyShootout!;
    for (let i = 0; i < 60 * 10; i++) stepMatch(st, DT, createEmptyInput());
    expect(pen.phase).toBe('aiming');
    expect(pen.kicks).toHaveLength(0);
    stepMatch(st, DT, input({ shootJustReleased: true, shootHoldTime: 0.5 }));
    expect(pen.phase).toBe('shooting');
    expect(pen.power).toBeCloseTo(0.5 / 0.85, 5);
    runShootout(st, 5); // let it resolve this kick at least
    expect(pen.kicks.length).toBeGreaterThanOrEqual(1);
    expect(pen.kicks[0].team).toBe('home');
  });

  it('human shooter: tap (very short hold) uses default power, long hold caps at 1', () => {
    const st = makeMatch({ controlSide: 'home', penalties: true });
    startPenaltyShootout(st);
    stepMatch(st, DT, input({ shootJustReleased: true, shootHoldTime: 0.02 }));
    expect(st.penaltyShootout!.power).toBeCloseTo(0.74, 5);
    const st2 = makeMatch({ controlSide: 'home', penalties: true });
    startPenaltyShootout(st2);
    stepMatch(st2, DT, input({ shootJustReleased: true, shootHoldTime: 1.2 }));
    expect(st2.penaltyShootout!.power).toBe(1);
  });

  it('human shooter aim stays inside its range however long a direction is held', () => {
    const st = makeMatch({ controlSide: 'home', penalties: true });
    startPenaltyShootout(st);
    for (let i = 0; i < 600; i++) stepMatch(st, DT, input({ moveX: 1, moveZ: 1 }));
    const pen = st.penaltyShootout!;
    expect(pen.aimX).toBeGreaterThanOrEqual(-1);
    expect(pen.aimX).toBeLessThanOrEqual(1);
    expect(pen.aimY).toBeGreaterThanOrEqual(0.1);
    expect(pen.aimY).toBeLessThanOrEqual(0.95);
  });

  it('human keeper: AI takes its kick automatically and the human dive is used', () => {
    const st = makeMatch({ controlSide: 'away', penalties: true });
    startPenaltyShootout(st); // home kicks first -> human (away) is keeper
    const pen = st.penaltyShootout!;
    let ticks = 0;
    while (pen.phase === 'aiming' && ticks < 600) {
      stepMatch(st, DT, input({ moveZ: 1, moveX: 1 }));
      ticks++;
    }
    expect(pen.phase).toBe('shooting');
    expect(pen.keeperDive).not.toBe(0);
  });

  it('human vs AI full shootout completes when the human always shoots', () => {
    const st = makeMatch({ controlSide: 'home', penalties: true }, 2026);
    startPenaltyShootout(st);
    let t = 0;
    runShootout(st, 400, (s) => {
      t++;
      const pen = s.penaltyShootout!;
      if (pen.turn === 'home' && pen.phase === 'aiming' && t % 30 === 0) {
        return input({ shootJustReleased: true, shootHoldTime: 0.4 });
      }
      return createEmptyInput();
    });
    expect(st.phase).toBe('fulltime');
    expect(st.winner === 'home' || st.winner === 'away').toBe(true);
  });

  // Shootout camera sits behind the spot looking at the +X goal, so +Z (aimX > 0, keeperDive +1) is screen-right
  // and the HUD reticle draws aimX>0 to the right and aimY>0 upwards. Keyboard: Right/D => moveX=+1,
  // Up/W => moveZ=-1 (src/render/inputManager.ts).
  it('BUG: pressing Right moves the penalty aim to the right (not down)', () => {
    const st = makeMatch({ controlSide: 'home', penalties: true });
    startPenaltyShootout(st);
    const pen = st.penaltyShootout!;
    const y0 = pen.aimY;
    for (let i = 0; i < 15; i++) stepMatch(st, DT, input({ moveX: 1 }));
    expect(pen.aimX).toBeGreaterThan(0.1);
    expect(pen.aimY).toBeCloseTo(y0, 5);
  });

  it('BUG: pressing Up raises the penalty aim (not moves it left)', () => {
    const st = makeMatch({ controlSide: 'home', penalties: true });
    startPenaltyShootout(st);
    const pen = st.penaltyShootout!;
    const y0 = pen.aimY;
    for (let i = 0; i < 15; i++) stepMatch(st, DT, input({ moveZ: -1 }));
    expect(pen.aimY).toBeGreaterThan(y0 + 0.1);
    expect(pen.aimX).toBeCloseTo(0, 5);
  });

  it('BUG: as keeper, pressing Left dives left and Right dives right', () => {
    const st = makeMatch({ controlSide: 'away', penalties: true });
    startPenaltyShootout(st);
    const pen = st.penaltyShootout!;
    stepMatch(st, DT, input({ moveX: -1 }));
    expect(pen.keeperDive).toBe(-1);
    stepMatch(st, DT, input({ moveX: 1 }));
    expect(pen.keeperDive).toBe(1);
  });
});

describe('start-in-penalties path and match finalisation', () => {
  it('quick penalties: createMatchState + startPenaltyShootout gives a clean shootout state', () => {
    const st = makeMatch({ extraTime: false, penalties: true, controlSide: 'home' });
    startPenaltyShootout(st);
    expect(st.phase).toBe('penalty-shootout');
    const pen = st.penaltyShootout!;
    expect(pen.round).toBe(1);
    expect(pen.turn).toBe('home');
    expect(pen.homeScore).toBe(0);
    expect(pen.awayScore).toBe(0);
    expect(pen.winner).toBeNull();
    expect(st.ball.ownerId).toBeNull();
    expect(st.ball.pos.x).toBeCloseTo(PITCH.HALF_LENGTH - PITCH.PENALTY_SPOT_DIST, 5);
    expect(st.ball.pos.z).toBe(0);
    expect(st.players.some((p) => p.hasBall)).toBe(false);
  });

  it('quick penalties to the end: summary is 0-0 with pens and a winner', () => {
    const st = makeMatch({ extraTime: false, penalties: true }, 555);
    startPenaltyShootout(st);
    runShootout(st);
    const sum = buildMatchSummary(st);
    expect(sum.homeScore).toBe(0);
    expect(sum.awayScore).toBe(0);
    expect(sum.homePenScore).toBeDefined();
    expect(sum.winner).not.toBe('draw');
    expect(sum.winner).toBe(sum.homePenScore! > sum.awayPenScore! ? 'home' : 'away');
  });

  it('stepping after the shootout is over changes nothing', () => {
    const st = makeMatch({ penalties: true }, 99);
    startPenaltyShootout(st);
    runShootout(st);
    const snap = JSON.stringify(st.penaltyShootout);
    for (let i = 0; i < 300; i++) stepMatch(st, DT, input({ shootJustReleased: true, shootHoldTime: 0.5 }));
    expect(JSON.stringify(st.penaltyShootout)).toBe(snap);
    expect(st.phase).toBe('fulltime');
  });

  it('BUG: shootout started from live play does not leave a player flagged as carrying the ball', () => {
    const st = makeMatch({ extraTime: false, penalties: true }, 4242);
    goToSecondHalf(st);
    // play a little so someone owns the ball
    let g = 0;
    while (!st.ball.ownerId && g < 3000) { stepMatch(st, DT, createEmptyInput()); g++; }
    expect(st.ball.ownerId).not.toBeNull();
    st.homeScore = st.awayScore = 0;
    endCurrentPeriod(st);
    expect(st.phase).toBe('penalty-shootout');
    expect(st.players.filter((p) => p.hasBall)).toHaveLength(0);
  });

  it('finalizeMatch without a shootout picks winner by score; with a shootout, by pens', () => {
    const st = makeMatch();
    st.homeScore = 0;
    st.awayScore = 1;
    finalizeMatch(st);
    expect(st.winner).toBe('away');
    const st2 = makeMatch();
    st2.homeScore = 1;
    st2.awayScore = 1;
    startPenaltyShootout(st2);
    st2.penaltyShootout!.winner = 'home';
    st2.penaltyShootout!.homeScore = 4;
    st2.penaltyShootout!.awayScore = 3;
    finalizeMatch(st2);
    expect(st2.winner).toBe('home');
    expect(buildMatchSummary(st2).winner).toBe('home');
  });

  it('BUG: full-time banner after a shootout mentions the penalty score', () => {
    const st = makeMatch({ penalties: true }, 8080);
    st.homeScore = 2;
    st.awayScore = 2;
    startPenaltyShootout(st);
    runShootout(st);
    const pen = st.penaltyShootout!;
    const text = `${st.bannerText} ${st.bannerSubtext} ${st.commentary.map((c) => c.text).join(' | ')}`;
    expect(text).toMatch(new RegExp(`${pen.homeScore}\\s*[–-]\\s*${pen.awayScore}`));
  });
});
