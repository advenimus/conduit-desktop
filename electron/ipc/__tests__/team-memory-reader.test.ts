// @vitest-environment node
// The app's team switch reader for memory: the answer comes from the team agent trust reader, and
// the account's name is what the team sees on a memory an agent saved.
import { beforeEach, describe, expect, it, vi } from 'vitest';

const account = vi.hoisted(() => ({ auth: {} as { profile?: { display_name?: string | null }; user?: { email?: string } } }));
const answers = vi.hoisted(() => ({ byVault: {} as Record<string, string>, asked: [] as string[] }));

vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ authService: { getAuthState: () => account.auth } }) },
}));
vi.mock('../team-trust-ipc.js', () => ({
  teamTrust: () => ({
    agentMemory: (vaultId: string) => {
      answers.asked.push(vaultId);
      return answers.byVault[vaultId] ?? 'unknown';
    },
  }),
}));

const { appTeamMemory } = await import('../team-memory-reader.js');

beforeEach(() => {
  account.auth = {};
  answers.byVault = {};
  answers.asked = [];
});

describe('the team memory reader', () => {
  it('answers for a team vault with what the team trust reader says, and asks it for that vault', () => {
    answers.byVault = { 'tv-1': 'allowed', 'tv-2': 'off' };

    expect([appTeamMemory().agentMemory('tv-1'), appTeamMemory().agentMemory('tv-2'), appTeamMemory().agentMemory('tv-3')]).toEqual(['allowed', 'off', 'unknown']);
    expect(answers.asked).toEqual(['tv-1', 'tv-2', 'tv-3']);
  });

  it('names the person by the account\'s display name, trimmed', () => {
    account.auth = { profile: { display_name: '  Chris Lee  ' }, user: { email: 'chris@example.com' } };

    expect(appTeamMemory().person()).toBe('Chris Lee');
  });

  it('falls back to the start of the email when there is no display name, or it is blank', () => {
    account.auth = { profile: { display_name: '   ' }, user: { email: 'chris@example.com' } };
    expect(appTeamMemory().person()).toBe('chris');

    account.auth = { profile: { display_name: null }, user: { email: 'sam.editor@example.com' } };
    expect(appTeamMemory().person()).toBe('sam.editor');

    account.auth = { user: { email: 'pat@example.com' } };
    expect(appTeamMemory().person()).toBe('pat');
  });

  it('names no one when the account has neither', () => {
    expect(appTeamMemory().person()).toBeNull();
    account.auth = { profile: { display_name: '' }, user: {} };
    expect(appTeamMemory().person()).toBeNull();
  });
});
