// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ALL_OPEN_VAULTS, chosenReach, readReach, reachesVault, reachRefusal, savedReach } from '../vault-reach.js';
import type { ChatEvent } from '../chat-events.js';

const NAMES: Record<string, string> = { 'lin-work': 'Work', 'tv-clinic': 'Clinic' };
const nameOf = (id: string) => NAMES[id] ?? null;

describe('which vaults a chat reaches', () => {
  it('reaches every vault, including one opened later, by default', () => {
    expect(reachesVault(ALL_OPEN_VAULTS, 'lin-work')).toBe(true);
    expect(reachesVault(ALL_OPEN_VAULTS, 'opened-later')).toBe(true);
  });

  it('reaches only the chosen vaults when limited', () => {
    const reach = chosenReach(['tv-clinic'], nameOf);
    expect(reach).toEqual({ kind: 'chosen', vaults: [{ id: 'tv-clinic', name: 'Clinic' }] });
    expect(reachesVault(reach, 'tv-clinic')).toBe(true);
    expect(reachesVault(reach, 'lin-work')).toBe(false);
    expect(reachesVault(reach, 'opened-later')).toBe(false);
  });

  it('takes "all" as every open vault, and drops a vault chosen twice', () => {
    expect(chosenReach('all', nameOf)).toEqual(ALL_OPEN_VAULTS);
    expect(chosenReach(['lin-work', 'lin-work'], nameOf)).toEqual({ kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] });
  });

  it('refuses a choice it cannot read, an empty one, and a vault it does not know', () => {
    expect(() => chosenReach([], nameOf)).toThrow('Choose at least one vault, or All open vaults.');
    for (const bad of [undefined, null, 'some', 7, [7], [''], {}, [['lin-work']], ['v'.repeat(501)]]) expect(() => chosenReach(bad, nameOf)).toThrow('Say which vaults the chat can reach.');
    expect(() => chosenReach(['lin-home'], nameOf)).toThrow('That vault is not open.');
    expect(() => chosenReach(Array.from({ length: 101 }, (_, i) => `v${i}`), () => 'V')).toThrow('Say which vaults the chat can reach.');
    expect(chosenReach(Array.from({ length: 100 }, (_, i) => `v${i}`), () => 'V')).toMatchObject({ kind: 'chosen', vaults: { length: 100 } });
    expect(chosenReach(['v'.repeat(500)], () => 'V')).toEqual({ kind: 'chosen', vaults: [{ id: 'v'.repeat(500), name: 'V' }] });
  });

  it('reads a reach as it was saved, and a damaged one as reaching no vault', () => {
    const chosen = { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] };
    const many = Array.from({ length: 101 }, (_, i) => ({ id: `v${i}`, name: 'V' }));
    expect(readReach({ kind: 'all' })).toEqual(ALL_OPEN_VAULTS);
    expect(readReach(chosen)).toEqual(chosen);
    expect(readReach({ kind: 'chosen', vaults: many.slice(1) })).toEqual({ kind: 'chosen', vaults: many.slice(1) });
    expect(readReach({ kind: 'chosen', vaults: [{ id: 'x', name: 'n'.repeat(500) }] })).toEqual({ kind: 'chosen', vaults: [{ id: 'x', name: 'n'.repeat(500) }] });
    const none = { kind: 'chosen', vaults: [] };
    for (const bad of [
      undefined, null, 'all', { kind: 'some' }, { kind: 'some', vaults: chosen.vaults }, { kind: 'chosen' }, { kind: 'chosen', vaults: [{ id: 'x' }] },
      { kind: 'chosen', vaults: [{ id: '', name: 'x' }] }, { kind: 'chosen', vaults: 'x' }, { kind: 'chosen', vaults: [null] }, { kind: 'chosen', vaults: ['x'] },
      { kind: 'chosen', vaults: [{ id: 'x', name: 'n'.repeat(501) }] }, { kind: 'chosen', vaults: many },
      { kind: 'chosen', vaults: [...chosen.vaults, { id: '' }] },
    ]) {
      expect(readReach(bad)).toEqual(none);
    }
  });

  it("is the saved chat's latest reach, or every open vault when it never limited it", () => {
    const limited: ChatEvent = { type: 'vault_reach', reach: { kind: 'chosen', vaults: [{ id: 'lin-work', name: 'Work' }] } };
    const widened: ChatEvent = { type: 'vault_reach', reach: { kind: 'all' } };
    const said: ChatEvent = { type: 'user_message', text: 'hi' };
    expect(savedReach([said])).toEqual(ALL_OPEN_VAULTS);
    expect(savedReach([said, limited])).toEqual(limited.reach);
    expect(savedReach([limited, said, widened])).toEqual(ALL_OPEN_VAULTS);
    expect(savedReach([widened, limited, said])).toEqual(limited.reach);
  });

  it('lets only a provider whose requests are tied to their chat be limited', () => {
    const limited = chosenReach(['lin-work'], nameOf);
    expect(reachRefusal('claude', limited)).toBeNull();
    expect(reachRefusal('codex', ALL_OPEN_VAULTS)).toBeNull();
    expect(reachRefusal('codex', limited)).toBe('Codex chats reach every open vault for now. Start a Claude chat to limit which vaults it can reach.');
  });
});
