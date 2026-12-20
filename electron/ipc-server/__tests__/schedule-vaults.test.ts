// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { scheduleVaults } from '../schedule-vaults.js';

const OPEN = [
  { id: 'v-home', name: 'Home' },
  { id: 'v-office', name: 'Office' },
];

describe('the vaults a scheduled chat an agent sets up reaches', () => {
  it('is every open vault for "all", outside any chat', () => {
    expect(scheduleVaults('all', OPEN, null)).toEqual({ kind: 'all' });
    expect(scheduleVaults('all', OPEN, { kind: 'all' })).toEqual({ kind: 'all' });
  });

  it('refuses "all" from a chat that reaches only chosen vaults, naming the vaults it reaches', () => {
    const reach = { kind: 'chosen' as const, vaults: [{ id: 'v-home', name: 'Home' }] };
    expect(scheduleVaults('all', OPEN, reach)).toEqual({
      kind: 'refused',
      code: 'VAULT_OUT_OF_REACH',
      message: 'This chat reaches only "Home", so a scheduled chat it sets up can reach only those vaults. Name them in vaults.',
    });
  });

  it('is the open vaults named by id or by name, each once, in the order given', () => {
    expect(scheduleVaults(['Office', 'v-home', 'v-office'], OPEN, null)).toEqual({ kind: 'chosen', ids: ['v-office', 'v-home'] });
    expect(scheduleVaults([' Home '], OPEN, null)).toEqual({ kind: 'chosen', ids: ['v-home'] });
  });

  it('is unnamed when the call leaves vaults out', () => {
    expect(scheduleVaults(undefined, OPEN, null)).toEqual({ kind: 'unnamed' });
  });

  it('refuses a vault that is not open, listing the open ones', () => {
    expect(scheduleVaults(['Clinic'], OPEN, null)).toEqual({
      kind: 'refused',
      code: 'VAULT_NOT_OPEN',
      message: 'No open vault has the id or name "Clinic". Open vaults: "Home" (id v-home), "Office" (id v-office). If the vault is locked or closed, ask the user to open it in Conduit.',
    });
  });

  it('refuses a name two open vaults share, asking for the id', () => {
    const twins = [...OPEN, { id: 'v-home-2', name: 'Home' }];
    expect(scheduleVaults(['Home'], twins, null)).toEqual({
      kind: 'refused',
      code: 'VAULT_AMBIGUOUS',
      message: 'More than one open vault is called "Home", so name it by its id: "Home" (id v-home), "Home" (id v-home-2).',
    });
    expect(scheduleVaults(['v-home-2'], twins, null)).toEqual({ kind: 'chosen', ids: ['v-home-2'] });
  });

  it('refuses a vault outside the asking chat\'s reach, and lets the vaults inside it through', () => {
    const reach = { kind: 'chosen' as const, vaults: [{ id: 'v-home', name: 'Home' }] };
    expect(scheduleVaults(['Home', 'Office'], OPEN, reach)).toEqual({
      kind: 'refused',
      code: 'VAULT_OUT_OF_REACH',
      message: 'This chat reaches only "Home", so a scheduled chat it sets up can reach only those vaults. Name them in vaults.',
    });
    expect(scheduleVaults(['v-home'], OPEN, reach)).toEqual({ kind: 'chosen', ids: ['v-home'] });
    expect(scheduleVaults(['Office'], OPEN, { kind: 'all' })).toEqual({ kind: 'chosen', ids: ['v-office'] });
  });

  it('refuses anything else: no vault, a value that is not text, or too many', () => {
    const unreadable = { kind: 'refused', code: 'INVALID_ARGUMENT', message: 'vaults must be "all" or a list of open vaults\' ids or names.' };
    for (const raw of [null, 'Home', 7, {}, [7], [''], ['  '], Array.from({ length: 101 }, (_, i) => `v${i}`)]) {
      expect([raw, scheduleVaults(raw, OPEN, null)]).toEqual([raw, unreadable]);
    }
    expect(scheduleVaults([], OPEN, null)).toEqual({ kind: 'refused', code: 'INVALID_ARGUMENT', message: 'Name at least one vault, or "all".' });
    const hundred = Array.from({ length: 100 }, () => 'Home');
    expect(scheduleVaults(hundred, OPEN, null)).toEqual({ kind: 'chosen', ids: ['v-home'] });
  });

  it('says when no vault is open, and names every vault a chat reaches', () => {
    expect(scheduleVaults(['Home'], [], null)).toMatchObject({ code: 'VAULT_NOT_OPEN', message: 'No open vault has the id or name "Home". No vault is open. If the vault is locked or closed, ask the user to open it in Conduit.' });
    const both = { kind: 'chosen' as const, vaults: OPEN };
    expect(scheduleVaults('all', OPEN, both)).toMatchObject({ message: 'This chat reaches only "Home", "Office", so a scheduled chat it sets up can reach only those vaults. Name them in vaults.' });
  });
});
