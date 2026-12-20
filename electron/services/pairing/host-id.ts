/** This computer's id as a pairing host: random, made once and kept beside the link keys. Not a secret. */

import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DIR_MODE, writeAtomic } from '../secure-store/sealed-lines.js';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;

export function hostIdIn(dir: string): string {
  const file = path.join(dir, 'host.json');
  try {
    const id = (JSON.parse(fs.readFileSync(file, 'utf8')) as { host_id?: unknown }).host_id;
    if (typeof id === 'string' && UUID_RE.test(id)) return id;
  } catch {
    // Missing or unreadable: a new id below.
  }
  const id = crypto.randomUUID();
  fs.mkdirSync(dir, { recursive: true, mode: DIR_MODE });
  writeAtomic(file, JSON.stringify({ host_id: id }));
  return id;
}
