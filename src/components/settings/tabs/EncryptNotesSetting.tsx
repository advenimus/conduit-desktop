import { useState } from "react";
import { errorText } from "../../../lib/errorText";
import { useEntryStore } from "../../../stores/entryStore";
import { toast } from "../../common/Toast";
import { Button, SettingsRow } from "@conduit/design-system";
import { SettingsSection } from "../SettingsSection";
import { vaultInvoke } from "../../../lib/vaultInvoke";
import type { SettingsVault } from "../vaults/settingsVault";

/** Converts every !!secret!! left in the picked vault's notes and documents into an encrypted secret chip. */
export default function EncryptNotesSetting({ vault }: { vault: SettingsVault }) {
  const [busy, setBusy] = useState(false);
  const loadAll = useEntryStore((s) => s.loadAll);

  const encryptAll = async () => {
    setBusy(true);
    try {
      const { entries, secrets } = await vaultInvoke<{ entries: number; secrets: number }>("secret_encrypt_all", {}, vault.id);
      await loadAll();
      toast.success(secrets === 0 ? `No unencrypted secrets found in ${vault.name}` : `${secrets} secrets encrypted in ${entries} ${entries === 1 ? "entry" : "entries"} of ${vault.name}`);
    } catch (err) {
      toast.error(errorText(err, "Couldn't encrypt the secrets"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <SettingsSection title="Notes">
      <SettingsRow
        title="Secrets in notes"
        description="Encrypts secrets in notes written before secret chips."
        control={
          <Button size="sm" onClick={() => void encryptAll()} loading={busy} loadingLabel="Encrypting...">
            Encrypt secrets
          </Button>
        }
      />
    </SettingsSection>
  );
}
