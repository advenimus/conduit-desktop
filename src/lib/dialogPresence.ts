import { useLayoutEffect } from "react";

let openDialogs = 0;
let listeners: ReadonlySet<() => void> = new Set();

/** The mark on the page root is for the style sheets: a rule that searches the page for a dialog restyles all of it on every change. */
function setOpenDialogs(count: number): void {
  openDialogs = count;
  document.documentElement.toggleAttribute("data-cv-dialog-open", count > 0);
  listeners.forEach((listener) => listener());
}

function holdDialogOpen(): () => void {
  setOpenDialogs(openDialogs + 1);
  return () => setOpenDialogs(openDialogs - 1);
}

/** Called by a dialog for as long as it is on screen. */
export function useDialogPresence(): void {
  useLayoutEffect(holdDialogOpen, []);
}

export function isDialogOpen(): boolean {
  return openDialogs > 0;
}

export function subscribeDialogPresence(listener: () => void): () => void {
  listeners = new Set(listeners).add(listener);
  return () => {
    listeners = new Set([...listeners].filter((l) => l !== listener));
  };
}
