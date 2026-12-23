// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { observedEmitter, openFacts, VaultFacts, type VaultFact } from '../app-sync-facts.js';
import { PersonalVaultOpenError } from '../../vault-session/open-errors.js';

describe('vault facts for main-process listeners', () => {
  it('pass each event to the windows first, then to every listener', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const order: string[] = [];
    const facts = new VaultFacts();
    facts.listen((f) => order.push(`listener ${f.kind} ${(f as { channel: string }).channel}`));
    const emitter = observedEmitter<{ 'sync:state-changed': { lineageId: string } }>({ emit: (channel) => order.push(`window ${channel}`) }, facts);
    emitter.emit('sync:state-changed', { lineageId: 'lin-1' });
    expect(order).toEqual(['window sync:state-changed', 'listener event sync:state-changed']);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it('a listener that throws is logged and the others still hear the fact', () => {
    const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
    const facts = new VaultFacts();
    const heard: VaultFact[] = [];
    facts.listen(() => {
      throw new TypeError('boom');
    });
    facts.listen(() => {
      throw 'boom';
    });
    facts.listen((f) => heard.push(f));
    const fact: VaultFact = { kind: 'open-refused', path: '/v/a.conduit', code: 'VAULT_NOT_OWNER' };
    facts.tell(fact);
    expect(heard).toEqual([fact]);
    expect(errors.mock.calls).toEqual([
      ['[sync] vault fact listener failed', { kind: 'open-refused', name: 'TypeError' }],
      ['[sync] vault fact listener failed', { kind: 'open-refused', name: 'Error' }],
    ]);
    errors.mockRestore();
  });

  it('an open that finished names its vault, file and how the password was accepted', () => {
    expect(openFacts.opened('/v/a.conduit', { lineageId: 'lin-1', unlock: { via: 's-newer' } })).toEqual({
      kind: 'opened',
      lineageId: 'lin-1',
      path: '/v/a.conduit',
      via: 's-newer',
    });
    expect(openFacts.opened('/v/a.conduit', { lineageId: 'lin-1', unlock: null })).toEqual({ kind: 'opened', lineageId: 'lin-1', path: '/v/a.conduit', via: null });
  });

  it('a refused open names its file and error code; other failures say nothing', () => {
    const notOwner = new PersonalVaultOpenError({ code: 'VAULT_SIGN_IN_REQUIRED', fileName: 'a.conduit' });
    expect(openFacts.refused('/v/a.conduit', notOwner)).toEqual({ kind: 'open-refused', path: '/v/a.conduit', code: 'VAULT_SIGN_IN_REQUIRED' });
    expect(openFacts.refused('/v/a.conduit', new Error('Invalid master password'))).toBeNull();
    expect(openFacts.refused('/v/a.conduit', 'x')).toBeNull();
  });
});
