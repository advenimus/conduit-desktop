/** Writes and removes the agent link file the helper reads to find and check this app. */

import fs from 'node:fs';
import path from 'node:path';
import { randomBytes } from 'node:crypto';
import { formatLink, parseLink, type AgentLink } from './link-file.js';

const OWNER_ONLY_FILE = 0o600;
const OWNER_ONLY_FOLDER = 0o700;

/**
 * Written to a new owner-only file and renamed into place, so a reader never sees half a link and a
 * symbolic link someone left at the name is replaced, never written through.
 */
export function writeAgentLink(file: string, link: AgentLink): void {
  const temp = `${file}.${randomBytes(8).toString('hex')}.tmp`;
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true, mode: OWNER_ONLY_FOLDER });
    const fd = fs.openSync(temp, 'wx', OWNER_ONLY_FILE);
    try {
      fs.writeFileSync(fd, formatLink(link));
    } finally {
      fs.closeSync(fd);
    }
    fs.renameSync(temp, file);
  } catch (e) {
    fs.rmSync(temp, { force: true });
    throw new Error(`Could not write the agent link ${file}: ${(e as Error).message}`);
  }
}

/** Removes the link this start wrote; a link a later start wrote stays. */
export function removeAgentLink(file: string, key: string): void {
  let text: string;
  try {
    text = fs.readFileSync(file, 'utf8');
  } catch (e) {
    if ((e as NodeJS.ErrnoException).code === 'ENOENT') return;
    throw e;
  }
  if (parseLink(text)?.key === key) fs.rmSync(file);
}
