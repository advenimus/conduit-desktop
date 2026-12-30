import { describe, expect, it } from 'vitest';
import { runGate, type RunGateFacts } from '../scheduled-run-gate.js';
import { ALL_OPEN_VAULTS, type VaultReach } from '../../chats/vault-reach.js';

const home = { id: 'v-home', name: 'Home' };
const office = { id: 'v-office', name: 'Office' };
const chosen = (...vaults: { id: string; name: string }[]): VaultReach => ({ kind: 'chosen', vaults });

function facts(over: Partial<RunGateFacts> & { open?: string[] }): RunGateFacts {
  const open = new Set(over.open ?? []);
  return {
    owner: 'user-1',
    viewer: 'user-1',
    reach: ALL_OPEN_VAULTS,
    isOpen: (id) => open.has(id),
    anyOpen: open.size > 0,
    ...over,
  };
}

describe('runGate', () => {
  it('starts a run reaching its chosen vaults once every one of them is open', () => {
    expect(runGate(facts({ reach: chosen(home, office), open: ['v-home', 'v-office'] }))).toEqual({ kind: 'start' });
  });

  it('waits, naming the chosen vaults that are not open', () => {
    expect(runGate(facts({ reach: chosen(home, office), open: ['v-home'] }))).toEqual({ kind: 'wait_for_vaults', vaults: [office] });
    expect(runGate(facts({ reach: chosen(home, office), open: [] }))).toEqual({ kind: 'wait_for_vaults', vaults: [home, office] });
  });

  it('waits on a chosen vault even while other vaults are open', () => {
    expect(runGate(facts({ reach: chosen(office), open: ['v-home'] }))).toEqual({ kind: 'wait_for_vaults', vaults: [office] });
  });

  it('starts a run reaching all open vaults once any vault is open', () => {
    expect(runGate(facts({ reach: ALL_OPEN_VAULTS, open: ['v-home'] }))).toEqual({ kind: 'start' });
  });

  it('waits for a vault to open when it reaches all open vaults and none is open', () => {
    expect(runGate(facts({ reach: ALL_OPEN_VAULTS, open: [] }))).toEqual({ kind: 'wait_for_any_vault' });
  });

  it('waits on a chosen reach with no vaults, never starting it with nothing to reach', () => {
    expect(runGate(facts({ reach: chosen(), open: ['v-home'] }))).toEqual({ kind: 'wait_for_any_vault' });
  });

  it('runs only for the account that made the scheduled chat', () => {
    const open = ['v-home'];
    expect(runGate(facts({ owner: 'user-1', viewer: 'user-2', open }))).toEqual({ kind: 'not_this_account' });
    expect(runGate(facts({ owner: 'user-1', viewer: null, open }))).toEqual({ kind: 'not_this_account' });
    expect(runGate(facts({ owner: null, viewer: 'user-1', open }))).toEqual({ kind: 'not_this_account' });
    expect(runGate(facts({ owner: null, viewer: null, open }))).toEqual({ kind: 'start' });
  });

  it('checks the account before the vaults', () => {
    expect(runGate(facts({ owner: 'user-1', viewer: 'user-2', reach: chosen(home), open: [] }))).toEqual({ kind: 'not_this_account' });
  });
});
