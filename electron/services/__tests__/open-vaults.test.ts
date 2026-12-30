// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { isUsable, OpenVaultRegistry } from '../open-vaults.js';

type Vault = { readonly name: string };
const v = (name: string): Vault => ({ name });

describe('OpenVaultRegistry', () => {
  it('holds several personal and several team vaults at once, each found by its id', () => {
    const reg = new OpenVaultRegistry<Vault>();
    const p1 = v('p1');
    const p2 = v('p2');
    const t1 = v('t1');
    const t2 = v('t2');
    reg.open({ id: 'lineage-1', kind: 'personal', vault: p1 });
    reg.open({ id: 'lineage-2', kind: 'personal', vault: p2 });
    reg.open({ id: 'team-1', kind: 'team', vault: t1, name: 'Clinic', teamId: 'org-1' });
    reg.open({ id: 'team-2', kind: 'team', vault: t2, name: 'Lab', teamId: 'org-1' });

    expect(reg.get('lineage-2')?.vault).toBe(p2);
    expect(reg.get('team-1')).toEqual({ id: 'team-1', kind: 'team', vault: t1, name: 'Clinic', teamId: 'org-1', lockReason: null });
    expect(reg.get('lineage-1')).toEqual({ id: 'lineage-1', kind: 'personal', vault: p1, name: null, teamId: null, lockReason: null });
    expect(reg.list().map((o) => o.id)).toEqual(['lineage-1', 'lineage-2', 'team-1', 'team-2']);
    expect(reg.list('personal').map((o) => o.vault)).toEqual([p1, p2]);
    expect(reg.list('team').map((o) => o.vault)).toEqual([t1, t2]);
    expect(reg.get('nope')).toBeNull();
  });

  it('never holds one vault twice: a second open of an open id is refused and the first stays', () => {
    const reg = new OpenVaultRegistry<Vault>();
    const first = v('first');
    reg.open({ id: 'lineage-1', kind: 'personal', vault: first });
    expect(() => reg.open({ id: 'lineage-1', kind: 'personal', vault: v('copy') })).toThrow('This vault is already open.');
    expect(() => reg.open({ id: 'lineage-1', kind: 'team', vault: v('team') })).toThrow('This vault is already open.');
    expect(reg.list().map((o) => o.vault)).toEqual([first]);
  });

  it('closing one vault leaves the others open, and the id can open again', () => {
    const reg = new OpenVaultRegistry<Vault>();
    const p = v('p');
    const t = v('t');
    reg.open({ id: 'lineage-1', kind: 'personal', vault: p });
    reg.open({ id: 'team-1', kind: 'team', vault: t });

    expect(reg.close('lineage-1')?.vault).toBe(p);
    expect(reg.get('lineage-1')).toBeNull();
    expect(reg.list().map((o) => o.vault)).toEqual([t]);
    expect(reg.close('lineage-1')).toBeNull();

    const again = v('again');
    reg.open({ id: 'lineage-1', kind: 'personal', vault: again });
    expect(reg.get('lineage-1')?.vault).toBe(again);
  });

  it('each vault has its own lock reason', () => {
    const reg = new OpenVaultRegistry<Vault>();
    reg.open({ id: 'lineage-1', kind: 'personal', vault: v('p1') });
    reg.open({ id: 'lineage-2', kind: 'personal', vault: v('p2'), lockReason: 'not_owner' });
    reg.open({ id: 'team-1', kind: 'team', vault: v('t1') });

    reg.setLockReason('lineage-1', 'open_elsewhere');

    expect(reg.lockReason('lineage-1')).toBe('open_elsewhere');
    expect(reg.lockReason('lineage-2')).toBe('not_owner');
    expect(reg.lockReason('team-1')).toBeNull();
    expect(reg.get('lineage-1')?.lockReason).toBe('open_elsewhere');

    reg.setLockReason('lineage-2', null);
    expect(reg.lockReason('lineage-2')).toBeNull();
    expect(reg.lockReason('lineage-1')).toBe('open_elsewhere');
  });

  it('a vault that is not open has no lock reason, and cannot be given one', () => {
    const reg = new OpenVaultRegistry<Vault>();
    expect(reg.lockReason('gone')).toBeNull();
    expect(() => reg.setLockReason('gone', 'open_elsewhere')).toThrow('This vault is not open.');
    expect(reg.list()).toEqual([]);
  });

  it('renaming an open vault changes only its name', () => {
    const reg = new OpenVaultRegistry<Vault>();
    const t = v('t');
    reg.open({ id: 'team-1', kind: 'team', vault: t, name: 'Clinic', teamId: 'org-1', lockReason: 'not_owner' });
    reg.open({ id: 'team-2', kind: 'team', vault: v('t2'), name: 'Lab' });
    reg.rename('team-1', 'Birchwood Clinic');
    expect(reg.get('team-1')).toEqual({ id: 'team-1', kind: 'team', vault: t, name: 'Birchwood Clinic', teamId: 'org-1', lockReason: 'not_owner' });
    expect(reg.get('team-2')?.name).toBe('Lab');
    expect(() => reg.rename('gone', 'x')).toThrow('This vault is not open.');
  });

  it('refuses a vault with no id', () => {
    const reg = new OpenVaultRegistry<Vault>();
    expect(() => reg.open({ id: '', kind: 'team', vault: v('t') })).toThrow('An open vault needs an id.');
    expect(reg.list()).toEqual([]);
  });

  it('the vault opened last is in front; the user can bring any open vault to front, or none', () => {
    const reg = new OpenVaultRegistry<Vault>();
    expect(reg.activeId()).toBeNull();
    reg.open({ id: 'lineage-1', kind: 'personal', vault: v('p1') });
    reg.open({ id: 'team-1', kind: 'team', vault: v('t1') });
    expect(reg.activeId()).toBe('team-1');
    reg.activate('lineage-1');
    expect(reg.activeId()).toBe('lineage-1');
    reg.activate(null);
    expect(reg.activeId()).toBeNull();
    expect(() => reg.activate('gone')).toThrow('This vault is not open.');
    expect(reg.activeId()).toBeNull();
  });

  it('closing the vault in front leaves no vault in front; closing another keeps it', () => {
    const reg = new OpenVaultRegistry<Vault>();
    reg.open({ id: 'lineage-1', kind: 'personal', vault: v('p1') });
    reg.open({ id: 'lineage-2', kind: 'personal', vault: v('p2') });
    reg.close('lineage-1');
    expect(reg.activeId()).toBe('lineage-2');
    reg.close('lineage-2');
    expect(reg.activeId()).toBeNull();
  });

  it('tells its listeners after every change, and a failing listener stops neither the change nor the others', () => {
    const reg = new OpenVaultRegistry<Vault>();
    const seen: string[] = [];
    const logged = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    reg.onChange(() => {
      throw new TypeError('listener broke');
    });
    reg.onChange(() => seen.push(`${reg.list().map((o) => `${o.id}:${o.lockReason ?? 'open'}`).join(',')}|${reg.activeId()}`));
    reg.open({ id: 'lineage-1', kind: 'personal', vault: v('p1') });
    reg.open({ id: 'team-1', kind: 'team', vault: v('t1') });
    reg.setLockReason('lineage-1', 'open_elsewhere');
    reg.rename('team-1', 'Clinic');
    reg.activate('lineage-1');
    reg.close('team-1');
    reg.close('team-1');
    expect(seen).toEqual([
      'lineage-1:open|lineage-1',
      'lineage-1:open,team-1:open|team-1',
      'lineage-1:open_elsewhere,team-1:open|team-1',
      'lineage-1:open_elsewhere,team-1:open|team-1',
      'lineage-1:open_elsewhere,team-1:open|lineage-1',
      'lineage-1:open_elsewhere|lineage-1',
    ]);
    expect(logged.mock.calls[0]).toEqual(['[vault] an open-vault listener failed', { name: 'TypeError' }]);
    logged.mockRestore();
  });
});

describe('isUsable', () => {
  const vault = (unlocked: boolean) => ({ isUnlocked: () => unlocked });

  it('is true only for an unlocked vault that is not soft-locked', () => {
    expect(isUsable({ lockReason: null, vault: vault(true) })).toBe(true);
    expect(isUsable({ lockReason: null, vault: vault(false) })).toBe(false);
    expect(isUsable({ lockReason: 'open_elsewhere', vault: vault(true) })).toBe(false);
  });
});
