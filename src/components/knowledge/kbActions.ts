import { vaultInvoke } from "../../lib/vaultInvoke";
import { errorText } from "../../lib/errorText";
import { useEntryStore } from "../../stores/entryStore";
import { patchVaultEntries } from "../../stores/vault-entries";
import { useVaultStore } from "../../stores/vaultStore";
import { toast } from "../common/Toast";
import type { EntryMeta } from "../../types/entry";

function isEntry(value: unknown): value is EntryMeta {
  return typeof value === "object" && value !== null && typeof (value as EntryMeta).id === "string" && typeof (value as EntryMeta).config === "object";
}

/**
 * Runs a knowledge IPC call on `vaultId` (the vault in front when left out) and reports failure as a
 * toast. A returned entry replaces the store's copy at once, so controls such as the kind picker don't
 * snap back while the full reload (which also picks up new secrets) runs in the background.
 */
export async function kbCall<T>(command: string, args: Record<string, unknown>, failure: string, vaultId?: string | null): Promise<T | null> {
  try {
    const result = await vaultInvoke<T>(command, args, vaultId ?? undefined);
    if (isEntry(result)) {
      useEntryStore.setState((s) =>
        patchVaultEntries(s, vaultId ?? null, useVaultStore.getState().activeVaultId, (l) => ({
          entries: l.entries.map((e) => (e.id === result.id ? result : e)),
          hiddenEntries: l.hiddenEntries.some((e) => e.id === result.id)
            ? l.hiddenEntries.map((e) => (e.id === result.id ? result : e))
            : [...l.hiddenEntries, result],
        })),
      );
    }
    void useEntryStore.getState().loadAll();
    return result;
  } catch (err) {
    toast.error(errorText(err, failure));
    return null;
  }
}
