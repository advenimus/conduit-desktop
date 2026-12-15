import { Select } from "../../ui";
import type { SettingsVault } from "./settingsVault";

interface Props {
  readonly vaults: readonly SettingsVault[];
  readonly value: string | null;
  readonly onChange: (vaultId: string) => void;
}

/** The vault the Security, Backup and Sync pages show and change, beside the page title. */
export default function SettingsVaultPicker({ vaults, value, onChange }: Props) {
  if (vaults.length === 0) return null;
  return (
    <Select
      data-cv-settings-vault=""
      aria-label="Vault"
      wrapperClassName="w-56!"
      value={value ?? ""}
      onChange={(e) => onChange(e.target.value)}
    >
      {vaults.map((v) => (
        <option key={v.id} value={v.id}>
          {v.kind === "team" ? `${v.name} (team)` : v.name}
        </option>
      ))}
    </Select>
  );
}
