/**
 * The memory overview for Settings, Memory (spec M4.7): every open vault with its memories opened
 * here, in the main process. A locked vault is listed with no memories and nothing is read from it.
 */

import { forAgent } from './memory-secrets.js';
import { LOAD_CAP } from './memory-rank.js';
import { memoryEntriesOf, openedOrNull, type MemoryPorts, type MemoryVaultRef } from './memory-store.js';
import type { MemoryMeta } from './memory-model.js';
import type { MemoryOverview, OverviewMemory, OverviewVault, VaultRole } from './memory-overview-model.js';

const lengthOf = (text: string): number => Array.from(text).length;

/** The user's role in a vault; null when it is not known, which counts as read only. */
export type VaultRoles = (vault: { readonly id: string; readonly kind: 'personal' | 'team' }) => VaultRole | null;

/** Personal vaults are the user's own; a team vault needs an editor or admin role. */
export function canWriteVault(ref: Pick<MemoryVaultRef, 'id' | 'kind'>, roles: VaultRoles): boolean {
  if (ref.kind === 'personal') return true;
  const role = roles(ref);
  return role === 'admin' || role === 'editor';
}

/** A team memory an agent wrote or changed that no person kept since (KB unseen agent edit rule). */
export function waitsForReview(kind: 'personal' | 'team', meta: MemoryMeta): boolean {
  return kind === 'team' && (meta.reviewed_at === undefined || meta.reviewed_at < meta.last_editor.at);
}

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
    const memory: OverviewMemory = { id: entry.id, about: meta.about, text, author: meta.last_editor, at: meta.last_editor.at, waitingForReview: waiting };
    group.memories.push(memory);
    if (!waiting) group.kept += lengthOf(text);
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
