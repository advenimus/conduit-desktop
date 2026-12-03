/** How the tool reference teaches the `vault` parameter of entry and credential tools. */

export const ONE_VAULT_NOTE = ' With several vaults open, name the vault with vault (its id or name, as list results show them).';

export const EVERY_VAULT_NOTE =
  ' Covers every open vault unless vault names one; each item says which vault it is in, and skipped_vaults lists open vaults that are locked.';

export const VAULT_PARAM = {
  type: 'string',
  description: 'The vault: its id or name, as list results show them. May be left out only while one vault is open.',
};

export const LIST_VAULT_PARAM = {
  type: 'string',
  description: 'Only this vault: its id or name. Leave it out to cover every open vault.',
};
