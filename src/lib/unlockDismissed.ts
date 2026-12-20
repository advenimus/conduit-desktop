const UNLOCK_DISMISSED_EVENT = "conduit:unlock-dismissed";

/** The unlock dialog was closed without opening the vault. */
export function announceUnlockDismissed(): void {
  document.dispatchEvent(new CustomEvent(UNLOCK_DISMISSED_EVENT));
}

/** Calls `handler` each time the unlock dialog is closed without opening the vault; returns the way to stop. */
export function onUnlockDismissed(handler: () => void): () => void {
  document.addEventListener(UNLOCK_DISMISSED_EVENT, handler);
  return () => document.removeEventListener(UNLOCK_DISMISSED_EVENT, handler);
}
