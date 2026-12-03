// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { chooseRestoreTarget, sameVault, type OpenVaultForRestore } from '../restore-target.js';

const A = { vaultId: 'vault-a', lineageId: 'lineage-a' };
const B = { vaultId: 'vault-b', lineageId: 'lineage-b' };

function open(identity: { vaultId: string | null; lineageId: string }, name: string, extra: Partial<OpenVaultForRestore> = {}): OpenVaultForRestore {
  return { ...identity, path: `/vaults/${name}.conduit`, selected: false, softLocked: false, ...extra };
}

const missing = (p: string) => ({ path: p, identity: 'missing' as const });

describe('which vault a backup is of', () => {
  it('matches by vault id, and by lineage only when a vault id is unknown', () => {
    expect(sameVault(A, A)).toBe(true);
    expect(sameVault(A, B)).toBe(false);
    expect(sameVault(A, { vaultId: 'vault-a', lineageId: 'other' })).toBe(true);
    expect(sameVault(A, { vaultId: 'vault-x', lineageId: 'lineage-a' })).toBe(false);
    expect(sameVault({ vaultId: null, lineageId: 'lineage-a' }, A)).toBe(true);
    expect(sameVault(A, { vaultId: null, lineageId: 'lineage-a' })).toBe(true);
    expect(sameVault(A, { vaultId: null, lineageId: 'lineage-b' })).toBe(false);
    expect(sameVault({ vaultId: null, lineageId: null }, { vaultId: null, lineageId: null })).toBe(false);
  });
});

describe('restoring a backup restores into the vault it came from', () => {
  it('into vault A when A is the vault in front', () => {
    const target = chooseRestoreTarget({ backup: A, open: [open(A, 'A', { selected: true }), open(B, 'B')], fallback: missing('/vaults/A.conduit') });
    expect(target).toEqual({ kind: 'open', lineageId: 'lineage-a', path: '/vaults/A.conduit' });
  });

  it('into vault A while vault B is in front; B is never the target', () => {
    const target = chooseRestoreTarget({ backup: A, open: [open(A, 'A'), open(B, 'B', { selected: true })], fallback: { path: '/vaults/B.conduit', identity: B } });
    expect(target).toEqual({ kind: 'open', lineageId: 'lineage-a', path: '/vaults/A.conduit' });
  });

  it('refuses a vault that another device took (soft-locked): open and unlock it first', () => {
    const target = chooseRestoreTarget({ backup: A, open: [open(A, 'A', { softLocked: true })], fallback: missing('/x.conduit') });
    expect(target).toEqual({ kind: 'refused', reason: 'not-open' });
  });

  it('with two open vaults of the same vault id, takes the one in front, else refuses', () => {
    const copy = open(A, 'copy');
    expect(chooseRestoreTarget({ backup: A, open: [open(A, 'A'), { ...copy, selected: true }], fallback: missing('/x') })).toEqual({
      kind: 'open',
      lineageId: 'lineage-a',
      path: '/vaults/copy.conduit',
    });
    expect(chooseRestoreTarget({ backup: A, open: [open(A, 'A'), copy], fallback: missing('/x') })).toEqual({ kind: 'refused', reason: 'ambiguous' });
  });
});

describe('a backup of a vault that is not open', () => {
  it('never overwrites the file of another open vault', () => {
    const target = chooseRestoreTarget({ backup: A, open: [open(B, 'B', { selected: true })], fallback: { path: '/vaults/B.conduit', identity: 'unreadable' } });
    expect(target).toEqual({ kind: 'refused', reason: 'other-vault' });
  });

  it('never overwrites a closed file of another vault', () => {
    expect(chooseRestoreTarget({ backup: A, open: [], fallback: { path: '/vaults/B.conduit', identity: B } })).toEqual({ kind: 'refused', reason: 'other-vault' });
  });

  it('replaces a closed file of the same vault, a missing file, or a file that does not open', () => {
    expect(chooseRestoreTarget({ backup: A, open: [], fallback: { path: '/vaults/A.conduit', identity: A } })).toEqual({ kind: 'file', path: '/vaults/A.conduit' });
    expect(chooseRestoreTarget({ backup: A, open: [open(B, 'B')], fallback: missing('/vaults/new.conduit') })).toEqual({ kind: 'file', path: '/vaults/new.conduit' });
    expect(chooseRestoreTarget({ backup: A, open: [], fallback: { path: '/vaults/broken.conduit', identity: 'unreadable' } })).toEqual({
      kind: 'file',
      path: '/vaults/broken.conduit',
    });
  });
});
