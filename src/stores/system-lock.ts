/**
 * The main process locked vaults on its own: the window closed to the tray, the screen locked, the
 * idle timer ran out, sign-out, or an update. When trusted vaults stayed open, the window keeps them
 * (with their tabs and chats) and drops only the vaults that locked; otherwise everything clears.
 */

import { useVaultStore } from "./vaultStore";
import { useSessionStore } from "./sessionStore";
import { useEntryStore } from "./entryStore";
import { useLayoutStore } from "./layoutStore";
import { useAiStore } from "./aiStore";

export const LOCKED_BY_SYSTEM_EVENT = "vault-locked-by-system";

function someVaultsStayedOpen(payload: unknown): boolean {
  return typeof payload === "object" && payload !== null && (payload as { stillOpen?: unknown }).stillOpen === true;
}

export async function followSystemLock(payload: unknown): Promise<void> {
  if (someVaultsStayedOpen(payload)) {
    await useVaultStore.getState().followLockedVaults();
    return;
  }
  useVaultStore.getState().setLocked();
  useSessionStore.getState().clearAll();
  useEntryStore.getState().clearSelection();
  useEntryStore.setState({ entries: [], folders: [] });
  useLayoutStore.getState().resetLayout();
  useAiStore.getState().resetConversationState();
}
