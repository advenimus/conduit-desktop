import { useState } from "react";
import { errorText } from "../../../lib/errorText";
import { useEntryStore } from "../../../stores/entryStore";
import { toast } from "../../common/Toast";
import { Button, SectionHeader } from "../../ui";
import { HINT } from "../settings-styles";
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
    <div>
      <SectionHeader title="Secrets in notes" />
      <p className={HINT}>
        Older notes may hold secrets written as !!secret!!, which are hidden on screen but stored unencrypted. This turns
        every one in {vault.name} into an encrypted secret and keeps a link to it in the text.
      </p>
      <Button className="mt-2" onClick={() => void encryptAll()} loading={busy}>
        Encrypt secrets in all notes
      </Button>
    </div>
  );
}
