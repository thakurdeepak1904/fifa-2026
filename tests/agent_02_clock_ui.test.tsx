// @vitest-environment jsdom
/**
 * Tester 02 — match clock from the player's side: the pause-menu "Skip to End of Half"
 * button in MatchView (src/ui/MatchView.tsx ~line 509) driven through the real component.
 * three.js renderer, input manager and audio are mocked; the engine is real, but
 * createMatchState is wrapped so each test can start from a prepared match state.
 */
import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import type { MatchState, MatchSettings } from '../src/game/types';

const hooks = vi.hoisted(() => ({
  prepare: null as null | ((s: MatchState, engine: any) => void),
  onPause: null as null | (() => void),
  state: null as null | MatchState,
}));

vi.mock('../src/render/StadiumRenderer', () => ({
  StadiumRenderer: class {
    syncAndRender() {}
    resize() {}
    dispose() {}
  },
}));

vi.mock('../src/render/inputManager', async () => {
  const engine = await vi.importActual<typeof import('../src/game/engine')>('../src/game/engine');
  return {
    InputManager: class {
      setScheme() {}
      attach(opts: { onPause?: () => void }) {
        hooks.onPause = opts.onPause ?? null;
      }
      detach() {}
      setEnabled() {}
      pollSystemButtons() {}
      sample() {
        return engine.createEmptyInput();
      }
    },
  };
});

vi.mock('../src/audio/soundEngine', () => ({
  soundEngine: new Proxy({}, { get: () => () => undefined }),
}));

vi.mock('../src/game/engine', async () => {
  const actual = await vi.importActual<typeof import('../src/game/engine')>('../src/game/engine');
  return {
    ...actual,
    createMatchState: (...args: Parameters<typeof actual.createMatchState>) => {
      const s = actual.createMatchState(args[0], args[1], args[2], 202603, args[4]);
      hooks.prepare?.(s, actual);
      hooks.state = s;
      return s;
    },
  };
});

import { MatchView } from '../src/ui/MatchView';
import { cloneTeam, getTeamById } from '../src/data/teams';
import { DEFAULT_SETTINGS } from '../src/modes/storage';

const settings: MatchSettings = {
  difficulty: 'professional',
  halfLengthMinutes: 1,
  timeOfDay: 'day',
  weather: 'clear',
  stadiumId: 'metlife',
  camera: 'tele',
  extraTime: true,
  penalties: true,
  controlSide: 'home',
};

function mountAndPause(): MatchState {
  render(
    <MatchView
      homeTeam={cloneTeam(getTeamById('arg'))}
      awayTeam={cloneTeam(getTeamById('fra'))}
      matchSettings={settings}
      appSettings={{ ...DEFAULT_SETTINGS }}
      onExit={() => {}}
      onFinishMatch={() => {}}
      onToggleMute={() => {}}
    />,
  );
  expect(hooks.onPause).toBeTypeOf('function');
  act(() => hooks.onPause!());
  return hooks.state!;
}

function clickSkipAndRunOneFrame(state: MatchState, engine: any): void {
  fireEvent.click(screen.getByText(/Skip to End of Half/));
  // one engine frame, exactly as the game loop would run it once unpaused
  engine.stepMatch(state, 1 / 60, engine.createEmptyInput());
}

describe('Tester 02 — MatchView "Skip to End of Half"', () => {
  let engine: typeof import('../src/game/engine');

  beforeEach(async () => {
    engine = await vi.importActual<typeof import('../src/game/engine')>('../src/game/engine');
    // Keep the real game loop from running on its own: tests step the engine explicitly
    vi.stubGlobal('requestAnimationFrame', () => 0);
    vi.stubGlobal('cancelAnimationFrame', () => {});
    hooks.prepare = null;
    hooks.onPause = null;
    hooks.state = null;
  });

  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('first half, no stoppage: skipping ends the half on the next frame', () => {
    hooks.prepare = (s) => {
      s.phase = 'live';
      s.setPiece = null;
      s.clockSeconds = 20 * 60;
    };
    const state = mountAndPause();
    clickSkipAndRunOneFrame(state, engine);
    expect(state.phase).toBe('halftime');
  });

  it('second half, no stoppage, level score with ET on: skipping goes to the extra-time break', () => {
    hooks.prepare = (s, eng) => {
      s.phase = 'halftime';
      eng.startSecondHalf(s);
      s.phase = 'live';
      s.setPiece = null;
      s.clockSeconds = 70 * 60;
    };
    const state = mountAndPause();
    clickSkipAndRunOneFrame(state, engine);
    expect(state.phase).toBe('extra-time-break');
  });

  it('BUG: in the first half with 2 minutes of stoppage time, "Skip to End of Half" does not end the half', () => {
    hooks.prepare = (s) => {
      s.phase = 'live';
      s.setPiece = null;
      s.stoppageMinutes = 2; // e.g. four goals => half ends at 47:00
      s.clockSeconds = 30 * 60;
    };
    const state = mountAndPause();
    clickSkipAndRunOneFrame(state, engine);
    expect(state.phase, `clock was set to ${(state.clockSeconds / 60).toFixed(2)} min; half ends at 47:00`).toBe('halftime');
  });

  it('BUG: in the first half of extra time, "Skip to End of Half" rewinds the clock to 91:00 instead of ending ET1', () => {
    hooks.prepare = (s, eng) => {
      s.phase = 'extra-time-break';
      eng.startSecondHalf(s); // period 3, 90:00
      s.phase = 'live';
      s.setPiece = null;
      s.clockSeconds = 98 * 60;
    };
    const state = mountAndPause();
    fireEvent.click(screen.getByText(/Skip to End of Half/));
    expect(state.clockSeconds, 'clock must never move backwards').toBeGreaterThanOrEqual(98 * 60);
    engine.stepMatch(state, 1 / 60, engine.createEmptyInput());
    expect(state.period, 'ET first half should be over').toBe(4);
  });

  it('BUG: in the second half of extra time, "Skip to End of Half" rewinds the clock instead of ending the match', () => {
    hooks.prepare = (s, eng) => {
      s.phase = 'extra-time-break';
      eng.startSecondHalf(s);
      s.period = 4;
      s.phase = 'live';
      s.setPiece = null;
      s.clockSeconds = 112 * 60;
      s.homeScore = 2;
      s.awayScore = 1;
    };
    const state = mountAndPause();
    fireEvent.click(screen.getByText(/Skip to End of Half/));
    expect(state.clockSeconds, 'clock must never move backwards').toBeGreaterThanOrEqual(112 * 60);
    engine.stepMatch(state, 1 / 60, engine.createEmptyInput());
    expect(state.phase).toBe('fulltime');
  });
});
