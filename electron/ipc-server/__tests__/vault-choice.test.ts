import { describe, expect, it } from 'vitest';
import { chooseVault, type VaultOption } from '../vault-choice.js';
import { OPEN_ELSEWHERE_MESSAGE } from '../vault-guard.js';

const work: VaultOption = { id: 'lin-work', name: 'Work', lockReason: null, unlocked: true };
const clinic: VaultOption = { id: 'tv-clinic', name: 'Clinic', lockReason: null, unlocked: true };

describe('which vault a request reaches', () => {
  it('with one vault open, a call that leaves out vault reaches that vault', () => {
    expect(chooseVault(undefined, 'one', [work])).toEqual({ kind: 'named', id: 'lin-work' });
  });

  it('with several vaults open, a call that leaves out vault is refused with the open vaults listed', () => {
    expect(chooseVault(undefined, 'one', [work, clinic])).toEqual({
      kind: 'refused',
      code: 'VAULT_REQUIRED',
      message:
        'Several vaults are open, so say which one with vault (its id or name). ' +
        'Open vaults: "Work" (id lin-work), "Clinic" (id tv-clinic).',
    });
  });

  it('a call reaches the vault it names by id or by name, with several open', () => {
    expect(chooseVault('tv-clinic', 'one', [work, clinic])).toEqual({ kind: 'named', id: 'tv-clinic' });
    expect(chooseVault('Clinic', 'one', [work, clinic])).toEqual({ kind: 'named', id: 'tv-clinic' });
    expect(chooseVault('Work', 'one', [work, clinic])).toEqual({ kind: 'named', id: 'lin-work' });
  });

  it('a vault that is not open is refused, with the open vaults listed', () => {
    expect(chooseVault('Home', 'one', [work, clinic])).toEqual({
      kind: 'refused',
      code: 'VAULT_NOT_OPEN',
      message:
        'No open vault has the id or name "Home". Open vaults: "Work" (id lin-work), "Clinic" (id tv-clinic). ' +
        'If the vault is locked or closed, ask the user to open it in Conduit.',
    });
  });

  it('a named vault with no vault open is refused and says none is open', () => {
    expect(chooseVault('Home', 'one', [])).toEqual({
      kind: 'refused',
      code: 'VAULT_NOT_OPEN',
      message: 'No open vault has the id or name "Home". No vault is open. If the vault is locked or closed, ask the user to open it in Conduit.',
    });
  });

  it('a name two open vaults share is refused, and the agent is told to use the id', () => {
    const copy: VaultOption = { ...work, id: 'lin-copy' };
    expect(chooseVault('Work', 'one', [work, clinic, copy])).toEqual({
      kind: 'refused',
      code: 'VAULT_AMBIGUOUS',
      message: 'More than one open vault is called "Work", so name it by its id: "Work" (id lin-work), "Work" (id lin-copy).',
    });
  });

  it('a value that is one vault\'s id and another vault\'s name is refused, not guessed', () => {
    const odd: VaultOption = { ...clinic, id: 'tv-odd', name: 'lin-work' };
    expect(chooseVault('lin-work', 'one', [work, odd])).toMatchObject({ kind: 'refused', code: 'VAULT_AMBIGUOUS' });
  });

  it('a soft-locked vault is refused with the reason it is locked, named or the only one open', () => {
    const elsewhere: VaultOption = { ...work, lockReason: 'open_elsewhere', unlocked: false };
    const expected = { kind: 'refused', code: 'VAULT_LOCKED', message: OPEN_ELSEWHERE_MESSAGE, reason: 'open_elsewhere' };
    expect(chooseVault('Work', 'one', [elsewhere, clinic])).toEqual(expected);
    expect(chooseVault(undefined, 'one', [elsewhere])).toEqual(expected);
  });

  it('a vault that is locked with no reason is refused and named', () => {
    const locked: VaultOption = { ...work, unlocked: false };
    expect(chooseVault('lin-work', 'one', [locked, clinic])).toEqual({
      kind: 'refused',
      code: 'VAULT_LOCKED',
      message: 'The vault "Work" is locked. Ask the user to unlock it in Conduit.',
    });
  });

  it('a list or search that leaves out vault covers every open vault when several are open', () => {
    expect(chooseVault(undefined, 'every', [work, clinic])).toEqual({ kind: 'every' });
    expect(chooseVault(undefined, 'every', [work])).toEqual({ kind: 'named', id: 'lin-work' });
    expect(chooseVault('Clinic', 'every', [work, clinic])).toEqual({ kind: 'named', id: 'tv-clinic' });
  });

  it('a call that needs a vault only when it names one keeps the single-vault path when it names none', () => {
    expect(chooseVault(undefined, 'optional', [work, clinic])).toEqual({ kind: 'front' });
    expect(chooseVault(undefined, 'optional', [work])).toEqual({ kind: 'front' });
    expect(chooseVault('Work', 'optional', [work, clinic])).toEqual({ kind: 'named', id: 'lin-work' });
  });

  it('with no vault open, a call that names none keeps the single-vault path, which answers that the vault is locked', () => {
    for (const use of ['one', 'every', 'optional'] as const) expect(chooseVault(undefined, use, [])).toEqual({ kind: 'front' });
  });

  it('an empty vault counts as left out, and spaces around a name or id are ignored', () => {
    expect(chooseVault('', 'one', [work, clinic])).toMatchObject({ code: 'VAULT_REQUIRED' });
    expect(chooseVault('  ', 'one', [work])).toEqual({ kind: 'named', id: 'lin-work' });
    expect(chooseVault(null, 'one', [work])).toEqual({ kind: 'named', id: 'lin-work' });
    expect(chooseVault(' Clinic ', 'one', [work, clinic])).toEqual({ kind: 'named', id: 'tv-clinic' });
  });

  it('a vault that is not text is refused', () => {
    for (const bad of [42, true, { id: 'lin-work' }, ['Work']]) {
      expect(chooseVault(bad, 'one', [work])).toEqual({
        kind: 'refused',
        code: 'INVALID_ARGUMENT',
        message: 'vault must be the id or name of an open vault, as text.',
      });
    }
  });
});
