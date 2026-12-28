// @vitest-environment jsdom
/**
 * Career signings and promoted youth can be picked for the starting XI in the career Lineup tab,
 * and that lineup is the one career fixtures use.
 */
import React from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render } from '@testing-library/react';
import type { CareerState, SaveData, TeamData } from '../src/game/types';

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
import { buyPlayerTransfer, createCareer, getCareerTeam, setCareerStarter } from '../src/modes/career';

const KEY = 'fifa2026_desktop_save_v1';

afterEach(() => {
  cleanup();
  window.localStorage.clear();
  mvCalls.length = 0;
});

/** A career at 'mad' with one outfield signing bought from another club. */
function careerWithSigning(): { career: CareerState; signingId: string } {
  let career = createCareer('mad', 'T');
  career.budget = 999;
  for (const clubId of career.leagueTeamIds.filter((id) => id !== career.teamId)) {
    const club = career.customTeams[clubId];
    for (const p of club.players.filter((q) => q.position === 'FWD')) {
      const res = buyPlayerTransfer(career, clubId, p.id);
      if (res.ok) return { career: res.career, signingId: p.id };
    }
  }
  throw new Error('no signing possible');
}

describe('setCareerStarter', () => {
  it('puts a signing into the XI and sends the replaced starter to the bench', () => {
    const { career, signingId } = careerWithSigning();
    const before = getCareerTeam(career, career.teamId);
    expect(before.startingIds).not.toContain(signingId);
    const replaced = before.startingIds[9];
    const res = setCareerStarter(career, 9, signingId);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const t = getCareerTeam(res.career, res.career.teamId);
    expect(t.startingIds[9]).toBe(signingId);
    expect(t.benchIds).toContain(replaced);
    expect(t.benchIds).not.toContain(signingId);
    expect(new Set([...t.startingIds, ...t.benchIds]).size).toBe(t.players.length);
    expect(res.career.customLineup).toBe(true);
  });

  it('picking a player who already starts swaps the two slots', () => {
    const career = createCareer('mad', 'T');
    const t0 = getCareerTeam(career, career.teamId);
    const [a, b] = [t0.startingIds[2], t0.startingIds[7]];
    const res = setCareerStarter(career, 2, b);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    const t = getCareerTeam(res.career, res.career.teamId);
    expect(t.startingIds[2]).toBe(b);
    expect(t.startingIds[7]).toBe(a);
    expect(t.benchIds).toEqual(t0.benchIds);
  });

  it('keeps a goalkeeper in goal', () => {
    const career = createCareer('mad', 'T');
    const t0 = getCareerTeam(career, career.teamId);
    const outfield = t0.players.find((p) => p.position !== 'GK' && !t0.startingIds.includes(p.id))!;
    const res = setCareerStarter(career, 0, outfield.id);
    expect(res.ok).toBe(false);
  });

  it('a captain dropped to the bench hands the armband to the player coming in', () => {
    const career = createCareer('mad', 'T');
    const t0 = getCareerTeam(career, career.teamId);
    const slot = t0.startingIds.indexOf(t0.captainId);
    expect(slot).toBeGreaterThan(0);
    const sub = t0.benchIds.find((id) => t0.players.find((p) => p.id === id)?.position !== 'GK')!;
    const res = setCareerStarter(career, slot, sub);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(getCareerTeam(res.career, res.career.teamId).captainId).toBe(sub);
  });

  it('rejects an id that is not at the club', () => {
    const career = createCareer('mad', 'T');
    expect(setCareerStarter(career, 5, 'nobody').ok).toBe(false);
  });
});

describe('career Lineup tab', () => {
  async function openApp(save: SaveData) {
    window.localStorage.setItem(KEY, JSON.stringify(save));
    render(React.createElement(App));
    await act(async () => { await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { fireEvent.click(document.getElementById('nav-career')!); });
  }

  it('lets you pick a signing for the XI, and the next career fixture starts with them even over a Squad Builder lineup', async () => {
    const { career, signingId } = careerWithSigning();
    const save = createDefaultSave();
    save.career = career;
    // An older Squad Builder lineup for the club (no signing in it) must not override the career pick.
    const t0 = getCareerTeam(career, career.teamId);
    save.customSquads[career.teamId] = {
      startingIds: [...t0.startingIds], benchIds: [...t0.benchIds], captainId: t0.captainId,
      penaltyTakerId: t0.penaltyTakerId, freeKickTakerId: t0.freeKickTakerId, cornerTakerId: t0.cornerTakerId,
    };
    await openApp(save);
    await act(async () => { fireEvent.click(document.getElementById('career-tab-lineup')!); });
    const slot = document.getElementById('lineup-slot-9') as HTMLSelectElement;
    expect(Array.from(slot.options).map((o) => o.value)).toContain(signingId);
    await act(async () => { fireEvent.change(slot, { target: { value: signingId } }); });
    expect((document.getElementById('lineup-slot-9') as HTMLSelectElement).value).toBe(signingId);
    // The choice is saved.
    await act(async () => { await Promise.resolve(); });
    const stored = JSON.parse(window.localStorage.getItem(KEY)!);
    expect(stored.career.customTeams[career.teamId].startingIds[9]).toBe(signingId);

    await act(async () => { fireEvent.click(document.querySelector('.tab-btn')!); }); // back to the hub
    await act(async () => { fireEvent.click(document.getElementById('btn-play-career-fixture')!); });
    const props = mvCalls[mvCalls.length - 1];
    const used = props.homeTeam.id === career.teamId ? props.homeTeam : props.awayTeam;
    expect(used.startingIds[9]).toBe(signingId);
  });

  it('only offers goalkeepers for the goalkeeper slot', async () => {
    const save = createDefaultSave();
    save.career = createCareer('mad', 'T');
    await openApp(save);
    await act(async () => { fireEvent.click(document.getElementById('career-tab-lineup')!); });
    const team = getCareerTeam(save.career!, save.career!.teamId);
    const gkSlot = document.getElementById('lineup-slot-0') as HTMLSelectElement;
    for (const o of Array.from(gkSlot.options)) {
      expect(team.players.find((p) => p.id === o.value)?.position).toBe('GK');
    }
  });
});
