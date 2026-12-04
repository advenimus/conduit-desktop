/** A vault's name as the user sees it, the same in the window, the approval questions and the agent tools. */

export const TEAM_VAULT_NAME = 'Team vault';
const PERSONAL_VAULT_NAME = 'Vault';

/** A personal vault has no stored name: its file's base name without ".conduit". */
export function vaultFileName(filePath: string): string {
  return filePath.replace(/.*[/\\]/, '').replace(/\.conduit$/, '') || PERSONAL_VAULT_NAME;
}

export function vaultNameOf(open: { readonly kind: 'personal' | 'team'; readonly name: string | null; readonly vault: unknown }): string {
  if (open.kind === 'team') return open.name || TEAM_VAULT_NAME;
  return vaultFileName((open.vault as { getFilePath(): string }).getFilePath());
}
