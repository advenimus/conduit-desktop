import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));

/** A recording or a host message that does not match what the stand-in replays. */
export class StandInError extends Error {
  constructor(message) {
    super(message);
    this.name = 'StandInError';
  }
}

/** The provider versions every recording must be stamped with. */
export function pinnedVersions() {
  return JSON.parse(fs.readFileSync(path.join(HERE, 'versions.json'), 'utf8'));
}
