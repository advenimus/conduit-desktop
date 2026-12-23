// @vitest-environment node
// The memory module's port over the app's open vaults: the chat's reach, and the memory home found
// among the open personal vaults by its lineage or its file. A team vault is never the home.
import { describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../../open-vaults.js';
import { appMemoryPorts } from '../app-memory.js';
import { inMemoryUses } from '../memory-uses.js';

const fakeVault = (file: string, unlocked = true) => ({ getFilePath: () => file, isUnlocked: () => unlocked });

function registry() {
  const open = new OpenVaultRegistry<ReturnType<typeof fakeVault>>();
  open.open({ id: 'lin-a', kind: 'personal', vault: fakeVault('/vaults/A.conduit') });
  open.open({ id: 'lin-b', kind: 'personal', vault: fakeVault('/vaults/B.conduit', false) });
  open.open({ id: 'tv-1', kind: 'team', vault: fakeVault(''), name: 'Acme Ops', teamId: 't1' });
  return open;
}

const NO_TEAM = { agentMemory: () => 'unknown' as const, person: () => null };

const homeOf = (home: { path: string; lineageId: string | null } | null) => appMemoryPorts(registry(), null, () => home, inMemoryUses(), NO_TEAM).home();

describe('the memory home among the open vaults', () => {
  it('is the open personal vault with the home lineage, or else the home file', () => {
    expect(homeOf({ path: '/elsewhere/A.conduit', lineageId: 'lin-a' })).toMatchObject({ kind: 'open', ref: { id: 'lin-a', name: 'A', kind: 'personal', usable: true } });
    expect(homeOf({ path: '/vaults/B.conduit', lineageId: null })).toMatchObject({ kind: 'open', ref: { id: 'lin-b', name: 'B', usable: false } });
  });

  it('is named but not open when no open vault is the home', () => {
    expect(homeOf({ path: '/vaults/C.conduit', lineageId: 'lin-c' })).toEqual({ kind: 'closed', id: 'lin-c', name: 'C' });
  });

  it('is none when the user has no personal vault', () => {
    expect(homeOf(null)).toBeNull();
  });

  it('is never a team vault, even one that shares the home lineage id', () => {
    expect(homeOf({ path: '/vaults/T.conduit', lineageId: 'tv-1' })).toEqual({ kind: 'closed', id: 'tv-1', name: 'T' });
  });
});

describe('the vaults a chat reaches', () => {
  it('are the chosen vaults that are open, and name the chosen ones that are not', () => {
    const ports = appMemoryPorts(registry(), { kind: 'chosen', vaults: [{ id: 'lin-b', name: 'B' }, { id: 'lin-gone', name: 'Gone' }] }, () => null, inMemoryUses(), NO_TEAM);
    expect(ports.vaults().map((v) => v.id)).toEqual(['lin-b']);
    expect(ports.unopened()).toEqual([{ id: 'lin-gone', name: 'Gone' }]);
  });

  it('are every open vault for a chat that reaches all of them, with none left unopened', () => {
    const ports = appMemoryPorts(registry(), { kind: 'all' }, () => null, inMemoryUses(), NO_TEAM);
    expect(ports.vaults().map((v) => v.id)).toEqual(['lin-a', 'lin-b', 'tv-1']);
    expect(ports.unopened()).toEqual([]);
  });

  it('are every open vault, with none left unopened, for the user\'s own Undo (no chat)', () => {
    const ports = appMemoryPorts(registry(), null, () => null, inMemoryUses(), NO_TEAM);
    expect(ports.vaults().map((v) => v.id)).toEqual(['lin-a', 'lin-b', 'tv-1']);
    expect(ports.unopened()).toEqual([]);
  });
});

describe('the team answers', () => {
  it("come from the team switch reader and the account's name", () => {
    const asked: string[] = [];
    const ports = appMemoryPorts(registry(), null, () => null, inMemoryUses(), { agentMemory: (id) => (asked.push(id), 'read_only'), person: () => 'Chris' });
    expect(ports.teamMemory('tv-1')).toBe('read_only');
    expect(asked).toEqual(['tv-1']);
    expect(ports.person()).toBe('Chris');
  });
});

describe('the clock', () => {
  it('gives the time now by default', () => {
    const before = Date.now();
    const at = Date.parse(appMemoryPorts(registry(), null, () => null, inMemoryUses(), NO_TEAM).now());
    expect(at).toBeGreaterThanOrEqual(before);
    expect(at).toBeLessThanOrEqual(Date.now());
  });
});
