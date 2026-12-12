/**
 * What the Home "Agent learnings" card shows of memory (spec M4.5): the newest memories an agent
 * wrote or changed in the open vaults, opened here, and Undo for them. The window gets the opened
 * text only through this path, never a sealed value or a key.
 */

import { forAgent } from './memory-secrets.js';
import { MemoryError, memoryEntriesOf, memoryIn, openedOrNull, undoMemoryChange, type MemoryPorts, type VaultRoles } from './memory-store.js';
import { readMemoryHistory, type HomeMemory, type MemoryChange } from './memory-model.js';
import { waitsForReview } from './memory-review.js';
import { openMemoryText } from './memory-seal.js';

const UNNAMED_AGENT = 'An agent';

/** The newest memories an agent last wrote in the open, unlocked vaults; unreadable ones are left out. */
export function recentAgentMemories(ports: MemoryPorts, limit: number): HomeMemory[] {
  const found: HomeMemory[] = [];
  for (const ref of ports.vaults()) {
    if (!ref.usable) continue;
    for (const { entry, meta } of memoryEntriesOf(ref, false)) {
      if (meta.last_editor?.kind !== 'agent') continue;
      const opened = openedOrNull(ref, entry);
      if (opened === null) continue;
      found.push({
        id: entry.id,
        vault: { id: ref.id, name: ref.name },
        about: meta.about,
        text: forAgent(opened),
        agent: meta.last_editor.name ?? UNNAMED_AGENT,
        ...(ref.kind === 'team' && meta.last_editor.person ? { person: meta.last_editor.person } : {}),
        at: meta.last_editor.at,
        waitingForReview: waitsForReview(ref.kind, meta),
      });
    }
  }
  return found.sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0)).slice(0, limit);
}

export interface HomeUndoRequest {
  vaultId: string;
  memoryId: string;
  /** The change time the card showed: Undo refuses once the memory changed again. */
  at: string;
}

/** The change an agent's last write made, rebuilt from the memory's own revisions, so Undo needs no chat. */
function lastChange(found: NonNullable<ReturnType<typeof memoryIn>>, at: string): MemoryChange {
  const { ref, entry } = found;
  const vault = { id: ref.id, name: ref.name };
  const text = openMemoryText(ref.vault, entry.config);
  const history = readMemoryHistory(entry.config);
  if (history.length < 2) return { action: 'saved', vault, memory_id: entry.id, text, at };
  let before: string;
  try {
    before = ref.vault.openText(history[history.length - 2].text);
  } catch {
    throw new MemoryError('UNREADABLE', 'The earlier text of this memory cannot be opened, so Undo cannot give it back.');
  }
  return { action: 'edited', vault, memory_id: entry.id, text, at, before };
}

/** Undo for a row of the card: the user's own action, so it asks nothing (KB contract section 5). */
export function undoHomeMemory(ports: MemoryPorts, roles: VaultRoles, request: HomeUndoRequest): void {
  const ref = ports.vaults().find((r) => r.id === request.vaultId);
  if (!ref) throw new MemoryError('VAULT_NOT_OPEN', 'That vault is not open. Open it to undo this.');
  if (!ref.usable) throw new MemoryError('VAULT_LOCKED', `The vault "${ref.name}" is locked. Unlock it to undo this.`);
  const found = memoryIn(ref, request.memoryId);
  if (!found) throw new MemoryError('NOT_FOUND', 'This memory is gone already.');
  const editor = found.meta.last_editor;
  if (editor?.kind !== 'agent') throw new MemoryError('NOT_AGENT', 'An agent did not write this memory last, so there is nothing to undo here.');
  if (editor.at !== request.at) {
    throw new MemoryError('CHANGED_SINCE', 'This memory changed since the card showed it, so Undo would lose that change. Change it in Settings, Memory instead.');
  }
  undoMemoryChange(ports, roles, lastChange(found, editor.at));
}
