// @vitest-environment node
// The memory home until the user picks one (spec M4.2): the startup vault when it is personal, else
// the first personal vault in the startup list, else the user's personal vault. Never a team vault.
import { describe, expect, it } from 'vitest';
import { defaultMemoryHome } from '../default-home.js';

const A = { kind: 'personal' as const, path: '/vaults/A.conduit', lineageId: 'lin-a' };
const B = { kind: 'personal' as const, path: '/vaults/B.conduit', lineageId: null };
const TEAM = { kind: 'team' as const, teamVaultId: 'tv-1' };

describe('the memory home by default', () => {
  it('is the startup vault when that is a personal vault', () => {
    expect(defaultMemoryHome({ startup: [A], recent: ['/vaults/B.conduit', '/vaults/A.conduit'] })).toEqual({ path: '/vaults/A.conduit', lineageId: 'lin-a' });
  });

  it('is the first personal vault in a startup list, never a team vault before it', () => {
    expect(defaultMemoryHome({ startup: [TEAM, B, A], recent: ['/vaults/A.conduit'] })).toEqual({ path: '/vaults/B.conduit', lineageId: null });
  });

  it("is the user's personal vault when the startup vault is a team vault, the hub or not set", () => {
    const home = { path: '/vaults/B.conduit', lineageId: null };
    expect(defaultMemoryHome({ startup: [TEAM], recent: ['/vaults/B.conduit'] })).toEqual(home);
    expect(defaultMemoryHome({ startup: [], recent: ['/vaults/B.conduit'] })).toEqual(home);
    expect(defaultMemoryHome({ startup: null, recent: ['/vaults/B.conduit'] })).toEqual(home);
  });

  it('is the personal vault used last when the user has several and none opens at start', () => {
    expect(defaultMemoryHome({ startup: [TEAM], recent: ['/vaults/B.conduit', '/vaults/A.conduit'] })).toEqual({ path: '/vaults/B.conduit', lineageId: null });
  });

  it('is none for a user with no personal vault', () => {
    expect(defaultMemoryHome({ startup: [TEAM], recent: [] })).toBeNull();
    expect(defaultMemoryHome({ startup: null, recent: [] })).toBeNull();
  });
});
