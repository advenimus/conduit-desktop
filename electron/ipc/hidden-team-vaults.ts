/**
 * Team vaults the user removed from the Vaults panel on this computer, and the "last team vault
 * used" rule a Close ends. Pure: settings in, settings out (the same object when nothing changes).
 */

interface HiddenFields {
  readonly hidden_team_vaults?: readonly string[];
  readonly last_vault_type: 'personal' | 'team' | null;
  readonly last_team_vault_id: string | null;
}

export function withTeamVaultHidden<S extends HiddenFields>(settings: S, teamVaultId: string): S {
  const hidden = settings.hidden_team_vaults ?? [];
  if (hidden.includes(teamVaultId)) return settings;
  return { ...settings, hidden_team_vaults: [...hidden, teamVaultId] };
}

export function withTeamVaultShown<S extends HiddenFields>(settings: S, teamVaultId: string): S {
  const hidden = settings.hidden_team_vaults ?? [];
  if (!hidden.includes(teamVaultId)) return settings;
  return { ...settings, hidden_team_vaults: hidden.filter((id) => id !== teamVaultId) };
}

export function withLastTeamVaultForgotten<S extends HiddenFields>(settings: S, teamVaultId: string): S {
  if (settings.last_team_vault_id !== teamVaultId) return settings;
  return { ...settings, last_vault_type: null, last_team_vault_id: null };
}
