// @vitest-environment jsdom
/**
 * Fixer D — agent_12 12-7: Squad Builder edits for the career club are applied to career
 * fixtures (only when they still fit the current career roster).
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { SaveData, TeamData } from '../src/game/types';

vi.mock('../src/audio/soundEngine', () => ({
  soundEngine: new Proxy({}, { get: (_t, prop) => (prop === 'then' ? undefined : () => undefined) }),
}));
const mvCalls: Array<{ homeTeam: TeamData; awayTeam: TeamData }> = [];
vi.mock('../src/ui/MatchView', () => ({
  MatchView: (props: { homeTeam: TeamData; awayTeam: TeamData }) => {
    mvCalls.push(props);
    return React.createElement('div', { 'data-testid': 'mock-match' });
  },
}));

import { App } from '../src/App';
import { createDefaultSave } from '../src/modes/storage';
import { createCareer, getCareerTeam } from '../src/modes/career';

const KEY = 'fifa2026_desktop_save_v1';

async function startCareerFixture(save: SaveData) {
  window.localStorage.setItem(KEY, JSON.stringify(save));
  render(React.createElement(App));
  await act(async () => { await Promise.resolve(); await Promise.resolve(); });
  await act(async () => { fireEvent.click(document.getElementById('nav-career')!); });
  await act(async () => { fireEvent.click(document.getElementById('btn-play-career-fixture')!); });
  const props = mvCalls[mvCalls.length - 1];
  return props.homeTeam.id === save.career!.teamId ? props.homeTeam : props.awayTeam;
}

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  mvCalls.length = 0;
});

describe('career fixtures use the Squad Builder lineup (12-7)', () => {
  it('a saved lineup whose players are all at the club is used, and every other squad member is on the bench', async () => {
    const career = createCareer('mad', 'T');
    const team = getCareerTeam(career, career.teamId);
    const starters = [...team.startingIds];
    const swapIn = team.benchIds.find((id) => team.players.find((p) => p.id === id)?.position !== 'GK')!;
    starters[10] = swapIn;
    const save = createDefaultSave();
    save.career = career;
    save.customSquads[career.teamId] = {
      startingIds: starters,
      benchIds: [team.startingIds[10]],
      captainId: starters[1],
      penaltyTakerId: starters[9],
      freeKickTakerId: 'not_at_club',
      cornerTakerId: starters[8],
    };
    const used = await startCareerFixture(save);
    expect(used.startingIds).toEqual(starters);
    expect(used.captainId).toBe(starters[1]);
    expect(used.freeKickTakerId).toBe(team.freeKickTakerId); // unknown id falls back
    const all = new Set([...used.startingIds, ...used.benchIds]);
    expect(all.size).toBe(used.startingIds.length + used.benchIds.length);
    for (const p of team.players) expect(all.has(p.id)).toBe(true);
  });

  it('a saved lineup that names a player no longer at the club is ignored (career lineup kept)', async () => {
    const career = createCareer('mad', 'T');
    const team = getCareerTeam(career, career.teamId);
    const starters = [...team.startingIds];
    starters[5] = 'sold_player';
    const save = createDefaultSave();
    save.career = career;
    save.customSquads[career.teamId] = {
      startingIds: starters, benchIds: [], captainId: starters[0], penaltyTakerId: starters[0], freeKickTakerId: starters[0], cornerTakerId: starters[0],
    };
    const used = await startCareerFixture(save);
    expect(used.startingIds).toEqual(team.startingIds);
    expect(used.benchIds).toEqual(team.benchIds);
  });
});
