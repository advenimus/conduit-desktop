/** The `vault` parameter of tools that act on entries: which open vault the call reaches. */

export const VAULT_PARAM = {
  type: 'string',
  description:
    'The vault to act in: its id or name, as list and search results show them (prefer the id; a name two open vaults share is refused). ' +
    'May be left out only while one vault is open; with several open the call is refused and lists them.',
};

export const LIST_VAULT_PARAM = {
  type: 'string',
  description: 'Only this vault: its id or name, as results show them. Leave it out to cover every open vault.',
};

/** The vault the agent named, passed on as given (the app refuses one that is not text); nothing when left out. */
export function vaultArg(args: { vault?: unknown }): { vault?: unknown } {
  return args.vault === undefined ? {} : { vault: args.vault };
}

/** The `vault` parameter of tools that type text into a session: where the secret refs in that text come from. */
export const TYPING_VAULT_PARAM = {
  type: 'string',
  description:
    'The vault the secret refs in the typed text come from: its id or name, as list results show them. ' +
    'Leave it out to use the vault the session was opened from (connection_list shows it). ' +
    'Conduit always asks the user before typing a secret from another vault into the session.',
};
