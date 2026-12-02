// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { OpenVaultRegistry } from '../open-vaults.js';
import { PersonalOpenVault } from '../personal-open-vault.js';

type Vault = { readonly name: string };
const personal: Vault = { name: 'personal' };
const team: Vault = { name: 'team' };

function setup() {
  const registry = new OpenVaultRegistry<Vault>();
  registry.open({ id: 'tv-1', kind: 'team', vault: team });
  return { registry, slot: new PersonalOpenVault(registry) };
}

describe('PersonalOpenVault: the sync slot\'s personal vault in the open-vault registry', () => {
  it('the vault the slot holds is registered under its lineage id, beside open team vaults', () => {
    const { registry, slot } = setup();
    slot.follow('lineage-1', personal);
    expect(registry.get('lineage-1')).toEqual({ id: 'lineage-1', kind: 'personal', vault: personal, name: null, teamId: null, lockReason: null });
    expect(registry.list().map((o) => o.id)).toEqual(['tv-1', 'lineage-1']);
  });

  it('a soft-lock reason lands on the held vault only; a re-open of the same vault keeps it until cleared', () => {
    const { registry, slot } = setup();
    slot.follow('lineage-1', personal);
    slot.lockReason = 'open_elsewhere';
    expect(registry.lockReason('lineage-1')).toBe('open_elsewhere');
    expect(registry.lockReason('tv-1')).toBeNull();
    slot.follow('lineage-1', personal);
    expect(slot.lockReason).toBe('open_elsewhere');
    slot.lockReason = null;
    expect(registry.lockReason('lineage-1')).toBeNull();
  });

  it('the lock reason reads back exactly as last set, as the old field did, whatever the slot holds', () => {
    const { slot } = setup();
    const seen: unknown[] = [slot.lockReason];
    slot.lockReason = 'not_owner';
    seen.push(slot.lockReason);
    slot.follow('lineage-1', personal);
    seen.push(slot.lockReason);
    slot.lockReason = 'open_elsewhere';
    slot.follow('lineage-2', personal);
    seen.push(slot.lockReason);
    slot.follow(null, personal);
    seen.push(slot.lockReason);
    slot.lockReason = 'update_required';
    seen.push(slot.lockReason);
    slot.lockReason = null;
    seen.push(slot.lockReason);
    expect(seen).toEqual([null, 'not_owner', 'not_owner', 'open_elsewhere', 'open_elsewhere', 'update_required', null]);
  });

  it('an empty slot removes the personal vault and leaves team vaults open', () => {
    const { registry, slot } = setup();
    slot.follow('lineage-1', personal);
    slot.follow(null, personal);
    expect(registry.list().map((o) => o.id)).toEqual(['tv-1']);
  });
});
