/**
 * The one place a password, key, one-time code or recovery passphrase goes onto the clipboard. The
 * copy is marked as concealed for clipboard history tools where the platform has a marker, and is
 * cleared if the clipboard still holds it after SECRET_CLIPBOARD_CLEAR_MS, when a vault locks, or
 * when the app quits, as password managers do; something the user copied since is left alone. Only
 * a digest of the copied value is kept here.
 */

import crypto from 'node:crypto';
import { clipboard, ClipboardItem } from 'electron';
import { clipboardCall } from './rdp/clipboard-files.js';

/** How long a copied secret stays on the clipboard (1Password's default). */
export const SECRET_CLIPBOARD_CLEAR_MS = 90_000;
/**
 * The longest a quit waits to clear a copied secret. Electron's clipboard reads are promises, so
 * the check cannot run inside before-quit itself: the quit is held, the clipboard read and cleared,
 * and the quit goes on. A read that stalls does not keep the app open.
 */
export const QUIT_CLEAR_CAP_MS = 2_000;
const LOG = '[clipboard]';

const osFormat = (name: string): string => `electron application/osclipboard;format="${name}"`;
const DWORD_ZERO = new Uint8Array(4);

/**
 * The markers clipboard history tools read. macOS: the nspasteboard.org concealed and transient
 * types. Windows: kept out of Clipboard History, cloud clipboard and clipboard monitors. Linux: the
 * hint KDE's Klipper reads.
 */
export function concealedMarkers(platform: NodeJS.Platform): Record<string, string | Blob> {
  if (platform === 'darwin') {
    return { [osFormat('org.nspasteboard.ConcealedType')]: '', [osFormat('org.nspasteboard.TransientType')]: '' };
  }
  if (platform === 'win32') {
    return {
      [osFormat('ExcludeClipboardContentFromMonitorProcessing')]: new Blob([DWORD_ZERO]),
      [osFormat('CanIncludeInClipboardHistory')]: new Blob([DWORD_ZERO]),
      [osFormat('CanUploadToCloudClipboard')]: new Blob([DWORD_ZERO]),
    };
  }
  return { [osFormat('x-kde-passwordManagerHint')]: 'secret' };
}

export interface SecretClipboardPort {
  write(items: Record<string, string | Blob>): Promise<void>;
  readText(): Promise<string>;
  clear(): void;
}

export interface SecretClipboard {
  /** Copies `value`, concealed, and clears it later if it is still there. Rejects when the copy fails. */
  copy(value: string): Promise<void>;
  /** Clears the last copied secret now if the clipboard still holds it (a vault locked). Never rejects. */
  clearHeld(): Promise<void>;
  /**
   * The before-quit hook: while a copied secret may still be on the clipboard, holds this quit, clears
   * the secret if it is still there (at most QUIT_CLEAR_CAP_MS), then calls `quit`. True when it held
   * the quit; the caller then skips its own quit work, which runs on the next before-quit.
   */
  beforeQuit(event: { preventDefault(): void }, quit: () => void): boolean;
}

const digest = (value: string): string => crypto.createHash('sha256').update(value).digest('base64');

export function createSecretClipboard(
  port: SecretClipboardPort,
  platform: NodeJS.Platform = process.platform,
  clearAfterMs: number = SECRET_CLIPBOARD_CLEAR_MS,
): SecretClipboard {
  let held: { digest: string; timer: ReturnType<typeof setTimeout> } | null = null;
  let quitClear: Promise<void> | null = null;
  let quitCleared = false;

  const clearIfStillHeld = async (expected: string): Promise<void> => {
    if (held?.digest !== expected) return;
    held = null;
    try {
      if (digest(await port.readText()) === expected) port.clear();
    } catch (err) {
      console.warn(`${LOG} could not clear a copied secret`, { name: err instanceof Error ? err.name : 'Error' });
    }
  };

  const clearHeld = async (): Promise<void> => {
    if (!held) return;
    clearTimeout(held.timer);
    await clearIfStillHeld(held.digest);
  };

  return {
    async copy(value) {
      await port.write({ 'text/plain': value, ...concealedMarkers(platform) });
      if (held) clearTimeout(held.timer);
      const d = digest(value);
      const timer = setTimeout(() => void clearIfStillHeld(d), clearAfterMs);
      timer.unref?.();
      held = { digest: d, timer };
    },
    clearHeld,
    beforeQuit(event, quit) {
      if (quitCleared || (held === null && quitClear === null)) return false;
      event.preventDefault();
      quitClear ??= capped(clearHeld(), QUIT_CLEAR_CAP_MS).finally(() => {
        quitCleared = true;
        quit();
      });
      return true;
    },
  };
}

/** Settles when `work` does or after `ms`, whichever comes first. */
async function capped(work: Promise<void>, ms: number): Promise<void> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  const cap = new Promise<'cap'>((resolve) => {
    timer = setTimeout(() => resolve('cap'), ms);
  });
  try {
    if ((await Promise.race([work.then(() => 'done' as const), cap])) === 'cap') console.warn(`${LOG} clearing a copied secret took too long; quitting anyway`);
  } finally {
    clearTimeout(timer);
  }
}

const electronPort: SecretClipboardPort = {
  write: (items) => clipboardCall(() => clipboard.write([new ClipboardItem(items)])),
  readText: () => clipboardCall(() => clipboard.readText()),
  clear: () => clipboard.clear(),
};

let shared: SecretClipboard | null = null;

export function secretClipboard(): SecretClipboard {
  shared ??= createSecretClipboard(electronPort);
  return shared;
}
