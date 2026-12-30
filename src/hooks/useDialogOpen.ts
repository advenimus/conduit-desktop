import { useSyncExternalStore } from "react";
import { isDialogOpen, subscribeDialogPresence } from "../lib/dialogPresence";

/** True while any dialog is open in this window. */
export function useDialogOpen(): boolean {
  return useSyncExternalStore(subscribeDialogPresence, isDialogOpen);
}
