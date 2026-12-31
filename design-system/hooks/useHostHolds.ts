import { useLayoutEffect } from "react";
import { designHost, type HostFreezeReason } from "../host";

// Layout effects: a hold starts in the same commit that inserts the surface, before paint.

export function useHostFreeze(active: boolean, reason: HostFreezeReason, label?: string): void {
  useLayoutEffect(() => (active ? designHost().holdFreeze(reason, label) : undefined), [active, reason, label]);
}

/** Called by a dialog for as long as it is on screen. */
export function useHostDialogOpen(): void {
  useLayoutEffect(() => designHost().holdDialogOpen(), []);
}
