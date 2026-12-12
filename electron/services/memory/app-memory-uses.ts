/** The memory uses of this computer, kept beside the saved chats (spec M4.3). */

import path from 'node:path';
import { getDataDir } from '../env-config.js';
import { fileMemoryUses, type MemoryUses } from './memory-uses.js';

export const MEMORY_USES_FILE = path.join('chats', 'memory-uses.json');

let uses: MemoryUses | null = null;

export function appMemoryUses(): MemoryUses {
  uses ??= fileMemoryUses(() => path.join(getDataDir(), MEMORY_USES_FILE));
  return uses;
}
