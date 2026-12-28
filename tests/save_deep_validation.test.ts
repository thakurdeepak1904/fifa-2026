/**
 * Found by the save stress test: a save whose nested fields had the wrong type got past the
 * old shallow check and crashed the World Cup or Career screen. Those modes are now dropped.
 */
import { describe, it, expect } from 'vitest';
import { createDefaultSave, importSaveJson, sanitizeSaveData } from '../src/modes/storage';
import { createTournament } from '../src/modes/tournament';
import { createCareer } from '../src/modes/career';
import { TEAMS } from '../src/data/teams';

function busy() {
  const s = createDefaultSave();
  s.tournament = createTournament(TEAMS[0].id, 16, 1);
  s.career = createCareer(TEAMS[0].id, 'Test');
  return JSON.parse(JSON.stringify(s));
}

describe('deep save validation', () => {
  it('keeps a healthy tournament and career', () => {
    const s = sanitizeSaveData(busy());
    expect(s.tournament).not.toBeNull();
    expect(s.career).not.toBeNull();
  });

  it.each([
    ['career budget is text', (s: any) => { s.career.budget = 'lots'; }, 'career'],
    ['career inbox item subject is an object', (s: any) => { s.career.inbox.push({ id: 'x', date: 'd', from: 'f', subject: {}, body: 'b', read: false, type: 'info' }); }, 'career'],
    ['career player has no attributes', (s: any) => { const t = Object.values(s.career.customTeams)[0] as any; delete t.players[0].attributes; }, 'career'],
    ['tournament teamIds is an object', (s: any) => { s.tournament.teamIds = {}; }, 'tournament'],
    ['tournament match is null', (s: any) => { s.tournament.matches[0] = null; }, 'tournament'],
    ['tournament group is not a list', (s: any) => { const g = Object.keys(s.tournament.groups)[0]; s.tournament.groups[g] = 5; }, 'tournament'],
  ])('drops the mode when %s', (_name, breakIt, mode) => {
    const raw = busy();
    breakIt(raw);
    const s = sanitizeSaveData(raw);
    expect((s as any)[mode]).toBeNull();
    const other = mode === 'career' ? 'tournament' : 'career';
    expect((s as any)[other]).not.toBeNull();
  });

  it('drops only the broken custom squad and recent match entries', () => {
    const raw = busy();
    raw.customSquads = { arg: { startingIds: ['a'], benchIds: [] }, bra: { startingIds: 5, benchIds: [] } };
    raw.recentMatches = [
      { date: 'd', homeTeamId: 'arg', awayTeamId: 'bra', homeScore: 1, awayScore: 0, mode: 'kickoff' },
      { date: 'd', homeTeamId: 'arg', awayTeamId: 'bra', homeScore: {}, awayScore: 0, mode: 'kickoff' },
    ];
    const res = importSaveJson(JSON.stringify(raw));
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(Object.keys(res.data.customSquads)).toEqual(['arg']);
    expect(res.data.recentMatches).toHaveLength(1);
  });
});
