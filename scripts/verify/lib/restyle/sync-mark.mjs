// The sync mark in the vault pane's footer. The app checks for changes from other devices by itself now and
// then, and the mark turns for a moment, whatever the area is doing.

import { waitFor } from '../ui.mjs';

const WAIT = Object.freeze({ timeoutMs: 10_000, intervalMs: 40 });

/** Whether the vault's changes are in its file and no check runs, so the sync mark is at rest. */
export const isSaved = (device) => device.page.evaluate(async () => {
  const { useSyncStore } = await import('/src/stores/syncStore.ts');
  const { useVaultStore } = await import('/src/stores/vaultStore.ts');
  if (useVaultStore.getState().teamSyncState?.status === 'syncing') return false;
  const status = useSyncStore.getState().state?.status;
  return !status || (status.kind === 'up-to-date' && status.pendingPublish !== true && status.unsyncedOps === 0);
});

export const saved = (device) => waitFor(() => isSaved(device), { ...WAIT, label: `${device.name}: the vault is saved` });

const TRIES = 5;

/** Runs `take()` with the sync mark at rest before and after it, and again when it turned meanwhile. Returns its last result. */
export async function whileSaved(device, take) {
  for (let n = 1; ; n++) {
    await saved(device);
    const taken = await take();
    if (n === TRIES || (await isSaved(device))) return taken;
  }
}
