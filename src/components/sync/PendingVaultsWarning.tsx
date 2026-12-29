import { useState } from "react";
import { Button, Callout, Tag } from "@conduit/design-system";
import { syncApi } from "../../lib/sync-api";
import { errorText } from "../../lib/errorText";
import { useSyncStore } from "../../stores/syncStore";
import { isPendingPath } from "../../stores/sync-reducers";
import { toast } from "../common/Toast";
import { baseName, unsyncedText, unsyncedVaults } from "./sync-copy";

/** Locked vault row badge in the Vaults pane: this vault has changes that exist only on this device. */
export function PendingBadge({ vaultPath }: { vaultPath: string }) {
  const pending = useSyncStore((s) => isPendingPath(s.state, vaultPath));
  if (!pending) return null;
  return (
    <Tag tone="warning" title="Unlock this vault to sync them" className="max-w-full">
      Changes not yet synced
    </Tag>
  );
}

/** 5.11 start warning: sync is off but some vaults still hold changes that exist only here. */
export default function PendingVaultsWarning() {
  const state = useSyncStore((s) => s.state);
  const [busy, setBusy] = useState(false);
  const pending = unsyncedVaults(state);
  if (pending.length === 0) return null;

  const run = async (action: () => Promise<void>, failTitle: string) => {
    setBusy(true);
    try {
      await action();
      await useSyncStore.getState().refresh();
    } catch (err) {
      toast.error(failTitle, errorText(err, "Try again."));
    } finally {
      setBusy(false);
    }
  };
  const turnOn = () => run(async () => {
    await syncApi.setEnabled(true);
    toast.success("Multi-device sync is on", "The changes sync the next time you unlock the vault.");
  }, "Could not turn sync on");
  const exportThem = () => run(async () => {
    for (const p of pending) {
      const { path } = await syncApi.exportUnsynced(p.lineageId);
      toast.info("Exported unsynced changes", baseName(path));
    }
  }, "Could not export");

  return (
    <Callout
      tone="warning"
      size="sm"
      actions={
        <>
          <Button size="sm" variant="primary" disabled={busy} onClick={() => void turnOn()}>
            Turn sync back on
          </Button>
          <Button size="sm" disabled={busy} onClick={() => void exportThem()}>
            Export them
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-1">
        {pending.map((p) => (
          <p key={p.lineageId}>{unsyncedText(p)}</p>
        ))}
      </div>
    </Callout>
  );
}
