/**
 * memory_tidy (spec M4.4): merges repeats and drops stale or wrong memories in one call, one note
 * and one Undo. Every part is checked before the first is written, so a refused tidy changes nothing.
 */

import { ownedSecrets } from '../secrets/embedded-secrets.js';
import { memoryTextProblem, type MemoryEditor, type TidiedChange, type TidyMerge } from './memory-model.js';
import { agentRefusal, MemoryError, type MemoryPorts } from './memory-reach.js';
import { findMemory, forgetMemories, openedOrRefuse, reviseMemory, storedText, type FoundMemory } from './memory-store.js';

export interface TidyInput {
  merge?: { ids: readonly string[]; text: string }[];
  forget?: readonly string[];
}

interface PlannedMerge {
  first: FoundMemory;
  rest: FoundMemory[];
  text: string;
}

const labelOf = ({ ref }: FoundMemory) => `"${ref.name}"`;

function refuseUnlessAllowed(ports: MemoryPorts, found: FoundMemory, editor: MemoryEditor): void {
  const refused = agentRefusal(ports, found.ref, editor);
  if (refused) {
    throw new MemoryError('TEAM_MEMORY_READ_ONLY', `Agents can't change the team memories in ${labelOf(found)}: ${refused} Tell the user which memories to tidy there.`);
  }
}

/** A memory that owns a vault secret takes it along when it goes, and Undo could not bring the secret back. */
function refuseIfHoldsSecret(found: FoundMemory): void {
  if (ownedSecrets(found.ref.vault, found.entry.id).length > 0) {
    throw new MemoryError('HOLDS_SECRET', `The memory ${found.entry.id} holds a vault secret that would be deleted with it, and Undo could not bring that back. Change it with memory_save, or forget it on its own with memory_forget.`);
  }
}

function planMerge(ports: MemoryPorts, merge: { ids: readonly string[]; text: string }, editor: MemoryEditor): PlannedMerge {
  if (merge.ids.length < 2) throw new MemoryError('INVALID_ARGUMENT', 'A merge needs at least two memory ids. To correct one memory, use memory_save with replaces.');
  const [first, ...rest] = merge.ids.map((id) => findMemory(ports, id));
  const all = [first, ...rest];
  const vaults = [...new Set(all.map(labelOf))];
  if (vaults.length > 1) {
    throw new MemoryError('MERGE_ACROSS_VAULTS', `A merge stays inside one vault, and these memories are in ${vaults.join(' and ')}. Merge each vault's repeats on their own.`);
  }
  if (new Set(all.map((f) => f.meta.about)).size > 1) {
    throw new MemoryError('MERGE_ABOUT_DIFFERS', 'A memory about the user and a memory about a vault cannot merge: they reach different chats. Merge each kind on its own.');
  }
  const text = merge.text.trim();
  const problem = memoryTextProblem(text);
  if (problem) throw new MemoryError('INVALID_ARGUMENT', problem);
  all.forEach((found) => refuseUnlessAllowed(ports, found, editor));
  rest.forEach(refuseIfHoldsSecret);
  all.forEach(openedOrRefuse);
  storedText(ports, first.ref, text);
  return { first, rest, text };
}

function applyMerge(ports: MemoryPorts, { first, rest, text }: PlannedMerge, editor: MemoryEditor): TidyMerge {
  const saved = reviseMemory(ports, first, text, editor);
  const absorbedIds = rest.map((f) => f.entry.id);
  ports.uses.merge(first.entry.id, absorbedIds, ports.now());
  const absorbed = forgetMemories(ports, { ids: absorbedIds }, editor);
  const edit = saved.change?.action === 'edited' ? saved.change : null;
  return { vault: saved.vault, memory_id: first.entry.id, text: edit?.text ?? text, edit, absorbed };
}

export function tidyMemories(ports: MemoryPorts, input: TidyInput, editor: MemoryEditor): TidiedChange {
  const merges = input.merge ?? [];
  const drops = input.forget ?? [];
  if (merges.length === 0 && drops.length === 0) throw new MemoryError('INVALID_ARGUMENT', 'Nothing to tidy. Pass merge, forget or both.');
  const named = [...merges.flatMap((m) => m.ids), ...drops];
  if (new Set(named).size !== named.length) throw new MemoryError('INVALID_ARGUMENT', 'Each memory id can appear once in a tidy: in one merge, or in forget.');

  const plannedMerges = merges.map((merge) => planMerge(ports, merge, editor));
  const found = drops.map((id) => findMemory(ports, id));
  found.forEach((f) => {
    refuseUnlessAllowed(ports, f, editor);
    refuseIfHoldsSecret(f);
    openedOrRefuse(f);
  });

  const merged = plannedMerges.map((planned) => applyMerge(ports, planned, editor));
  const dropped = forgetMemories(ports, { ids: drops }, editor);
  return { action: 'tidied', merged, dropped };
}
