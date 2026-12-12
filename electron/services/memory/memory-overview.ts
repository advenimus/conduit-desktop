/**
 * The memory overview for Settings, Memory (spec M4.7): every open vault with its memories opened
 * here, in the main process. A locked vault is listed with no memories and nothing is read from it.
 */

import { forAgent } from './memory-secrets.js';
import { LOAD_CAP } from './memory-rank.js';
import { memoryEntriesOf, openedOrNull, type MemoryPorts, type MemoryVaultRef } from './memory-store.js';
import { keptTextOf, waitsForReview } from './memory-review.js';
import type { MemoryOverview, OverviewMemory, OverviewVault } from './memory-overview-model.js';
import { canWriteVault, type VaultRoles } from './memory-reach.js';
export { canWriteVault, type VaultRoles };

const lengthOf = (text: string): number => Array.from(text).length;

function groupOf(ref: MemoryVaultRef, roles: VaultRoles): OverviewVault {
  const group: OverviewVault = {
    id: ref.id,
    name: ref.name,
    kind: ref.kind,
    locked: !ref.usable,
    canWrite: canWriteVault(ref, roles),
    memories: [],
    unreadable: 0,
    kept: 0,
    overCap: false,
  };
  if (!ref.usable) return group;
  let entries: ReturnType<typeof memoryEntriesOf>;
  try {
    entries = memoryEntriesOf(ref, false);
  } catch {
    // A vault that cannot be read at all is listed as locked, as a chat treats it (M4.3).
    return { ...group, locked: true, canWrite: false };
  }
  for (const { entry, meta } of entries) {
    const opened = openedOrNull(ref, entry);
    if (opened === null) {
      group.unreadable++;
      continue;
    }
    const text = forAgent(opened);
    const waiting = waitsForReview(ref.kind, meta);
    let keptText: ReturnType<typeof keptTextOf>;
    try {
      keptText = waiting ? keptTextOf(ref, entry.config, meta) : null;
    } catch {
      group.unreadable++;
      continue;
    }
    const memory: OverviewMemory = {
      id: entry.id, about: meta.about, text, author: meta.last_editor, at: meta.last_editor.at, waitingForReview: waiting,
      ...(waiting ? { keptText: keptText === null ? null : forAgent(keptText.text) } : {}),
    };
    group.memories.push(memory);
    const loads = waiting ? memory.keptText ?? null : text;
    if (loads !== null) group.kept += lengthOf(loads);
  }
  group.overCap = group.kept > LOAD_CAP;
  return group;
}

export function memoryOverview(ports: MemoryPorts, roles: VaultRoles): MemoryOverview {
  const vaults = ports.openVaults().map((ref) => groupOf(ref, roles));
  return {
    vaults,
    moveTargets: vaults.filter((v) => !v.locked && v.canWrite).map(({ id, name }) => ({ id, name })),
  };
}
