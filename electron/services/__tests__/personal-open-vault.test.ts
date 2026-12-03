// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../open-vaults.js';
import { PersonalOpenVault } from '../personal-open-vault.js';

type Vault = { readonly name: string };
const a: Vault = { name: 'A' };
const b: Vault = { name: 'B' };
const team: Vault = { name: 'team' };

function setup() {
  const registry = new OpenVaultRegistry<Vault>();
  registry.open({ id: 'tv-1', kind: 'team', vault: team });
  return { registry, personal: new PersonalOpenVault(registry) };
}

describe('PersonalOpenVault: the open personal vaults in the open-vault registry', () => {
  it('each vault the sync manager holds is registered under its lineage id, beside open team vaults, and comes to front', () => {
    const { registry, personal } = setup();
    personal.opened('lineage-a', a);
    personal.opened('lineage-b', b);
    expect(registry.get('lineage-a')).toEqual({ id: 'lineage-a', kind: 'personal', vault: a, name: null, teamId: null, lockReason: null });
    expect(registry.list().map((o) => o.id)).toEqual(['tv-1', 'lineage-a', 'lineage-b']);
    expect(registry.activeId()).toBe('lineage-b');
  });

  it('a vault that closes leaves; the others stay', () => {
    const { registry, personal } = setup();
    personal.opened('lineage-a', a);
    personal.opened('lineage-b', b);
    personal.closed('lineage-a');
    personal.closed('lineage-a');
    expect(registry.list().map((o) => o.id)).toEqual(['tv-1', 'lineage-b']);
  });

  it('a vault re-opened after a soft lock replaces its entry and starts with no lock reason', () => {
    const { registry, personal } = setup();
    personal.opened('lineage-a', a);
    personal.setReasonOf(a, 'open_elsewhere');
    personal.opened('lineage-a', a);
    expect(registry.lockReason('lineage-a')).toBeNull();
    expect(registry.list().filter((o) => o.id === 'lineage-a')).toHaveLength(1);
  });

  it('a soft-lock reason lands on that vault only', () => {
    const { registry, personal } = setup();
    personal.opened('lineage-a', a);
    personal.opened('lineage-b', b);
    personal.setReasonOf(b, 'open_elsewhere');
    expect(registry.lockReason('lineage-b')).toBe('open_elsewhere');
    expect(registry.lockReason('lineage-a')).toBeNull();
    expect(registry.lockReason('tv-1')).toBeNull();
  });

  it('a soft-lock reason of a vault the sync manager does not hold goes nowhere', () => {
    const { registry, personal } = setup();
    personal.setReasonOf(a, 'not_owner');
    personal.opened('lineage-a', a);
    expect(registry.lockReason('lineage-a')).toBeNull();
  });
});
