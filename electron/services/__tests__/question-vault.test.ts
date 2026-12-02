// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { questionVaultOf } from '../question-vault.js';

function source({ unlocked = true, teamId = null as string | null, teamName = null as string | null, path = '/data/Work stuff.conduit' } = {}) {
  return {
    currentVaultPath: path,
    vault: { isUnlocked: () => unlocked },
    teamVaultManager: { getActiveVaultId: () => teamId, getActiveVaultName: () => teamName },
  };
}

describe('questionVaultOf', () => {
  it('names the personal vault after its file', () => {
    expect(questionVaultOf(source())).toEqual({ id: '/data/Work stuff.conduit', name: 'Work stuff' });
    expect(questionVaultOf(source({ path: 'C:\\Users\\me\\default.conduit' }))).toEqual({ id: 'C:\\Users\\me\\default.conduit', name: 'default' });
  });

  it('drops only the final .conduit from the file name', () => {
    expect(questionVaultOf(source({ path: '/data/old.conduit.copy.conduit' }))?.name).toBe('old.conduit.copy');
  });

  it('falls back to a plain name when the path has no file name', () => {
    expect(questionVaultOf(source({ path: '/data/' }))).toEqual({ id: '/data/', name: 'Vault' });
  });

  it('names an open team vault by its own name', () => {
    expect(questionVaultOf(source({ teamId: 'tv1', teamName: 'Ops team' }))).toEqual({ id: 'tv1', name: 'Ops team' });
  });

  it('falls back to a plain name when a team vault has none', () => {
    expect(questionVaultOf(source({ teamId: 'tv1' }))).toEqual({ id: 'tv1', name: 'Team vault' });
  });

  it('is null when no vault is open', () => {
    expect(questionVaultOf(source({ unlocked: false }))).toBeNull();
  });
});
