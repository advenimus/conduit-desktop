import { useFrontVaultName } from "../vault-panel/useFrontVaultName";
import { HINT } from "./settings-styles";

/** Names the vault a Settings page acts on, so a person with two vaults open knows which one a switch or button changes. */
export function FrontVaultNote({ prefix }: { prefix: string }) {
  const name = useFrontVaultName();
  if (name === null) return null;
  return (
    <p data-cv-settings-vault="" className={HINT}>
      {prefix} <span className="font-semibold text-ink-secondary">{name}</span>
    </p>
  );
}
