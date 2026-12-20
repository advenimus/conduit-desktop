// Keeps the data folder's copy of the agent helper that outside configs name on a Linux AppImage
// (see externalHelperPath), refreshed whenever the app version changes or the copy is missing.

import fs from 'node:fs';
import path from 'node:path';

export interface HelperCopyFiles {
  exists(file: string): boolean;
  read(file: string): string | null;
  copyExecutable(from: string, to: string): void;
  write(file: string, text: string): void;
}

export const nodeHelperCopyFiles: HelperCopyFiles = {
  exists: (file) => fs.existsSync(file),
  read: (file) => {
    try {
      return fs.readFileSync(file, 'utf-8');
    } catch {
      return null;
    }
  },
  copyExecutable(from, to) {
    fs.mkdirSync(path.dirname(to), { recursive: true });
    const partial = `${to}.${process.pid}.tmp`;
    fs.copyFileSync(from, partial);
    fs.chmodSync(partial, 0o755);
    fs.renameSync(partial, to);
  },
  write: (file, text) => fs.writeFileSync(file, text, { mode: 0o600 }),
};

/** Copies the helper to `copy` unless the copy there is from this app version. Returns true when it copied. */
export function refreshHelperCopy(helper: string, copy: string, version: string, files: HelperCopyFiles): boolean {
  const stamp = `${copy}.version`;
  if (files.exists(copy) && files.read(stamp)?.trim() === version) return false;
  files.copyExecutable(helper, copy);
  files.write(stamp, `${version}\n`);
  return true;
}
