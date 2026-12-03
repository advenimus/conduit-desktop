// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { NOT_OWNER_MESSAGE, OPEN_ELSEWHERE_MESSAGE, lockedMessageOf, vaultFailure } from '../vault-guard.js';

describe('MCP vault guard', () => {
  it('maps a vault call that raced the displacement to the locked error', () => {
    const blocked = Object.assign(new Error('Vault is locked'), { reason: 'open_elsewhere' });
    expect(vaultFailure('ENTRY_ERROR', blocked).payload).toEqual({ code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' });
    expect(vaultFailure('ENTRY_ERROR', new Error('Entry not found')).payload).toEqual({ code: 'ENTRY_ERROR', message: 'Error: Entry not found' });
    expect(vaultFailure('ENTRY_ERROR', Object.assign(new Error('x'), { reason: 'something_else' })).payload).toEqual({ code: 'ENTRY_ERROR', message: 'Error: x' });
  });

  it('S19 and S20: a soft lock for another account or an old app says why', () => {
    expect(lockedMessageOf('not_owner')).toBe('The vault is locked: it belongs to another Conduit account.');
    expect(lockedMessageOf('update_required')).toBe('The vault is locked: update Conduit to use it.');
    const raced = Object.assign(new Error('Vault is locked'), { reason: 'not_owner' });
    expect(vaultFailure('ENTRY_ERROR', raced).payload).toMatchObject({ code: 'VAULT_LOCKED', reason: 'not_owner', message: NOT_OWNER_MESSAGE });
  });
});
