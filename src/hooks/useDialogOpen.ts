import { useEffect, useState } from "react";

const DIALOG = "[data-dialog-content]";

/** True while any dialog is open in this window. */
export function useDialogOpen(): boolean {
  const [open, setOpen] = useState(() => document.querySelector(DIALOG) !== null);
  useEffect(() => {
    const check = () => setOpen(document.querySelector(DIALOG) !== null);
    check();
    const observer = new MutationObserver(check);
    observer.observe(document.body, { childList: true, subtree: true });
    return () => observer.disconnect();
  }, []);
  return open;
}
