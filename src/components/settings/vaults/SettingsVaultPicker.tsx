import { Select } from "../../ui";
import { HINT } from "../settings-styles";
import type { SettingsVault } from "./settingsVault";

interface Props {
  readonly vaults: readonly SettingsVault[];
  readonly value: string | null;
  readonly onChange: (vaultId: string) => void;
}

/** The vault the Security, Backup and Sync pages show and change, at the top of each. */
export default function SettingsVaultPicker({ vaults, value, onChange }: Props) {
  if (vaults.length === 0) {
    return (
      <p data-cv-settings-vault="" className={`mb-4 ${HINT}`}>
        No vault is open. Open a vault to change its settings.
      </p>
    );
  }
  return (
    <div data-cv-settings-vault="" className="mb-4 flex items-center gap-3 border-b border-divider pb-3">
      <label htmlFor="settings-vault" className="shrink-0 text-body font-semibold text-ink">
        Vault
      </label>
      <Select id="settings-vault" aria-label="Vault" wrapperClassName="max-w-xs" value={value ?? ""} onChange={(e) => onChange(e.target.value)}>
        {vaults.map((v) => (
          <option key={v.id} value={v.id}>
            {v.kind === "team" ? `${v.name} (team)` : v.name}
          </option>
        ))}
      </Select>
    </div>
  );
}
