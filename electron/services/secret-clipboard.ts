/**
 * The one place a password, key, one-time code or recovery passphrase goes onto the clipboard. The
 * copy is marked as concealed for clipboard history tools where the platform has a marker, and is
 * cleared after SECRET_CLIPBOARD_CLEAR_MS if the clipboard still holds it, as password managers do;
 * something the user copied since is left alone. Only a digest of the copied value is kept here.
 */

import crypto from 'node:crypto';
import { clipboard, ClipboardItem } from 'electron';
import { clipboardCall } from './rdp/clipboard-files.js';

/** How long a copied secret stays on the clipboard (1Password's default). */
export const SECRET_CLIPBOARD_CLEAR_MS = 90_000;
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
}

const digest = (value: string): string => crypto.createHash('sha256').update(value).digest('base64');

export function createSecretClipboard(
  port: SecretClipboardPort,
  platform: NodeJS.Platform = process.platform,
  clearAfterMs: number = SECRET_CLIPBOARD_CLEAR_MS,
): SecretClipboard {
  let held: { digest: string; timer: ReturnType<typeof setTimeout> } | null = null;

  const clearIfStillHeld = async (expected: string): Promise<void> => {
    if (held?.digest !== expected) return;
    held = null;
    try {
      if (digest(await port.readText()) === expected) port.clear();
    } catch (err) {
      console.warn(`${LOG} could not clear a copied secret`, { name: err instanceof Error ? err.name : 'Error' });
    }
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
  };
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
