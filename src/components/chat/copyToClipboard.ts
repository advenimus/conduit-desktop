import { toast } from "../common/Toast";

/** Puts text on the clipboard and says so in a toast; a failed copy gets the error toast. */
export function copyToClipboard(text: string, copied: string, failed: string): Promise<void> {
  return navigator.clipboard.writeText(text).then(
    () => void toast.success(copied),
    () => void toast.error(failed, "Conduit could not reach the clipboard."),
  );
}
