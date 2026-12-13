/**
 * The main-process memory module (spec M4.12): what a chat loads, and save, forget, list and Undo
 * for an agent in a chat. It reaches vaults through one narrow port: the open vaults the chat
 * reaches (with their lock state), the memory home and a clock. Memory text is opened only here.
 */

import { v4 as uuidv4 } from 'uuid';
export type { MemoryChange } from './memory-model.js';
import { createPlannedSecrets, refreshOrphans } from '../secrets/embedded-secrets.js';
import { convertSpans, forAgent, forChatIn, secretProblem } from './memory-secrets.js';
import { isEntryNotFound, type EntryMeta } from '../vault/vault.js';
import { DESKTOP_USER, isMemoryEntry, isWellFormedMemory, MEMORY_META_KEY, MEMORY_NAME, MEMORY_TEXT_MAX, memoryTextProblem, readMemory, readMemoryHistory, savedByLabel, type EditedChange, type ForgottenChange, type MemoryAbout, type MemoryChange, type MemoryEditor, type MemoryMeta, type SavedChange, type TidiedChange } from './memory-model.js';
import { newMemoryConfig, openMemoryText, revisedMemoryConfig, type MemoryEntryRef } from './memory-seal.js';
import { agentRefusal, canWriteVault, closedSources, editorIn, homeOf, landingVault, MemoryError, readOnlyRefusal, sourcesOf, type MemoryPorts, type MemoryVaultRef, type VaultRoles } from './memory-reach.js';
export { MemoryError };
export type { ClosedVault, MemoryHome, MemoryPorts, MemoryVault, MemoryVaultRef, TeamMemoryAnswer, VaultRoles } from './memory-reach.js';
import { cutAtCap, isStale, rankMemories } from './memory-rank.js';
import { logSkipped } from './memory-log.js';
import { keptTextOf, waitsForReview } from './memory-review.js';
import { UNDO_REASON } from '../knowledge/kb-revisions.js';
import { referencedSecretIds } from '../secrets/secret-refs.js';

export interface SaveInput {
  text: string;
  about: MemoryAbout;
  /** The vault a memory about a vault goes to, by id or name. */
  vault?: string;
  /** One id: that memory is edited in place. */
  replaces?: readonly string[];
}

export interface SavedMemory {
  id: string;
  vault: { id: string; name: string };
  about: MemoryAbout;
  status: 'saved' | 'waiting_for_review' | 'saved_to_home_instead';
  /** Why the memory is not where the agent asked, for the agent to tell the user. */
  message?: string;
  /** What the chat's note shows and Undo reverses; null when nothing changed. */
  change: SavedChange | EditedChange | null;
}

/** Why `text` cannot be a memory, judged as it is stored: after each `!!value!!` becomes its ref (contract section 2). */
export function storedTextProblem(text: string): string | null {
  return memoryTextProblem(convertSpans(text).text);
}

/** The text trimmed, or a refusal when it breaks the memory text rules. */
export function checkedText(raw: string): string {
  const clean = raw.trim();
  const problem = storedTextProblem(clean);
  if (problem) throw new MemoryError('INVALID_ARGUMENT', problem);
  return clean;
}

/** The text as stored in `target`: checked for secrets, its `!!value!!` spans planned as vault secrets, and short enough with their refs. */
export function storedText(ports: MemoryPorts, target: MemoryVaultRef, memoryText: string) {
  const open = ports.openVaults().filter((r) => r.usable).map((r) => r.vault);
  const problem = secretProblem(memoryText, target.vault, target.name, open);
  if (problem) throw new MemoryError('SECRET_IN_MEMORY', problem);
  const stored = convertSpans(memoryText);
  if (Array.from(stored.text).length > MEMORY_TEXT_MAX) {
    throw new MemoryError('INVALID_ARGUMENT', `A memory is at most ${MEMORY_TEXT_MAX} characters as stored, where each !!value!! becomes a longer vault secret ref. Keep it short.`);
  }
  return stored;
}

/** A save, an edit or a repeat save is one use of the memory it ends on. */
export function saveMemory(ports: MemoryPorts, input: SaveInput, editor: MemoryEditor): SavedMemory {
  const saved = savedMemory(ports, input, editor);
  ports.uses.record([saved.id], ports.now());
  return saved;
}

function savedMemory(ports: MemoryPorts, input: SaveInput, editor: MemoryEditor): SavedMemory {
  const memoryText = checkedText(input.text);
  if ((input.replaces?.length ?? 0) > 1) {
    throw new MemoryError('INVALID_ARGUMENT', 'replaces takes one memory id: the memory to edit. Forget the others with memory_forget.');
  }
  const replaced = input.replaces?.[0];
  if (replaced !== undefined) {
    const found = findMemory(ports, replaced);
    if (input.about !== found.meta.about) throw new MemoryError('INVALID_ARGUMENT', ABOUT_KEPT(found.meta.about));
    const refused = agentRefusal(ports, found.ref, editor);
    if (refused) return savedAtHome(ports, found.ref, memoryText, editor, refused);
    return reviseMemory(ports, found, memoryText, editor);
  }
  const target = landingVault(ports, input);
  const refused = agentRefusal(ports, target, editor);
  if (refused) return savedAtHome(ports, target, memoryText, editor, refused);
  return created(ports, target, memoryText, input.about, editor, 'saved');
}

const ABOUT_KEPT = (about: MemoryAbout) =>
  `This memory is about ${about === 'you' ? 'the user' : 'its vault'}, and an edit keeps that. To change what it is about, forget it with memory_forget and save a new memory.`;

/** A save meant for `team` kept in the memory home instead, about the user and naming the team vault (M4.2). */
function savedAtHome(ports: MemoryPorts, team: MemoryVaultRef, memoryText: string, editor: MemoryEditor, why: string): SavedMemory {
  const home = homeOf(ports);
  const named = `About the team vault "${team.name}": ${memoryText}`;
  const problem = storedTextProblem(named);
  if (problem) throw new MemoryError('INVALID_ARGUMENT', `${problem} This memory goes to the vault "${home.name}" with the team vault's name before it.`);
  const saved = created(ports, home, named, 'you', editor, 'saved_to_home_instead');
  const message = `The team vault "${team.name}" did not get this memory: ${why} It was saved in "${home.name}" as a memory about the user. Tell the user the team did not get it.`;
  return { ...saved, message };
}

function created(ports: MemoryPorts, target: MemoryVaultRef, memoryText: string, about: MemoryAbout, editor: MemoryEditor, status: SavedMemory['status']): SavedMemory {
  const stored = storedText(ports, target, memoryText);
  const at = ports.now();
  const id = uuidv4();
  const config = newMemoryConfig(target.vault, id, { text: stored.text, about, editor: editorIn(ports, target, editor), at, kept: keptOn(target, editor) });
  target.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });
  createPlannedSecrets(target.vault, id, stored.planned);
  const vault = labelOf(target);
  const waiting = !keptOn(target, editor);
  return { id, vault, about, status: waiting && status === 'saved' ? 'waiting_for_review' : status, change: { action: 'saved', vault, memory_id: id, text: stored.text, at, ...(waiting ? { waiting: true as const } : {}) } };
}

/** Personal memories, and memories a person writes, wait for no review (M4.5). */
const keptOn = (ref: MemoryVaultRef, editor: MemoryEditor): boolean => ref.kind === 'personal' || editor.kind === 'user';
const labelOf = (ref: MemoryVaultRef) => ({ id: ref.id, name: ref.name });

/** A new revision of a memory's text; what it is about stays. */
export function reviseMemory(ports: MemoryPorts, found: FoundMemory, memoryText: string, editor: MemoryEditor): SavedMemory {
  const { ref, entry, meta } = found;
  const { about } = meta;
  const vault = labelOf(ref);
  const before = forAgent(openMemoryText(ref.vault, entry));
  const stored = storedText(ports, ref, memoryText);
  const config = entry.config;
  const at = ports.now();
  const next = revisedMemoryConfig(ref.vault, entry, { text: stored.text, editor: editorIn(ports, ref, editor), at, kept: keptOn(ref, editor) });
  if (next === config) return { id: entry.id, vault, about, status: waitsForReview(ref.kind, meta) ? 'waiting_for_review' : 'saved', change: null };
  createPlannedSecrets(ref.vault, entry.id, stored.planned);
  ref.vault.updateEntry(entry.id, { config: next });
  refreshOrphans(ref.vault, entry.id);
  const waiting = waitsForReview(ref.kind, readMemory(next)!);
  const change: EditedChange = { action: 'edited', vault, memory_id: entry.id, text: stored.text, at, before, ...(waiting ? { waiting: true as const } : {}) };
  return { id: entry.id, vault, about, status: waiting ? 'waiting_for_review' : 'saved', change };
}

export interface LoadedMemory {
  id: string;
  text: string;
  about: MemoryAbout;
  /** Team memories only: "Saved by Chris's agent, Dec 12". */
  saved_by?: string;
}

export interface ChatMemories {
  /** Each vault with its memories, in the order the chat gets them. */
  vaults: { vault: { id: string; name: string }; memories: LoadedMemory[] }[];
  count: number;
  /** Memories past the load cap: not loaded, found with memory_list. */
  leftOut: number;
  /** Vaults in reach that are locked: their memories are not loaded. */
  locked: number;
  /** Vaults in reach that could not be read at all: skipped, and the chat starts. */
  unreadVaults: number;
  /** Memories no key of their vault's ring opens: left out, never deleted. */
  unreadable: number;
}

/** The memories of one vault, opened, newest change first; `onlyAboutYou` for a home outside the reach. */
export function memoryEntriesOf(ref: MemoryVaultRef, onlyAboutYou: boolean): { entry: EntryMeta; meta: MemoryMeta }[] {
  const at = (meta: MemoryMeta) => meta.last_editor?.at ?? '';
  return ref.vault.listEntries()
    .filter(isMemoryEntry)
    .map((entry) => ({ entry, meta: readMemory(entry.config)! }))
    .filter(({ meta }) => isWellFormedMemory(meta) && (!onlyAboutYou || meta.about === 'you'))
    .sort((a, b) => (at(a.meta) < at(b.meta) ? 1 : at(a.meta) > at(b.meta) ? -1 : 0));
}

interface Candidate extends LoadedMemory {
  ref: MemoryVaultRef;
  meta: MemoryMeta;
  /** When the memory last changed (`last_editor.at`): what loads rank by (contract section 6). */
  at: string;
  /** Waiting for review: the text as it stands now; `text` is then the last kept text. */
  waiting?: { text: string };
}

/** The memories of one vault that open, and how many do not; `heldBack` waits for review with no kept text to load. */
function candidatesOf(ref: MemoryVaultRef, onlyAboutYou: boolean): { candidates: Candidate[]; heldBack: Candidate[]; unreadable: number } {
  const candidates: Candidate[] = [];
  const heldBack: Candidate[] = [];
  let unreadable = 0;
  const forChat = forChatIn(ref.vault);
  for (const { entry, meta } of memoryEntriesOf(ref, onlyAboutYou)) {
    const opened = openedOrNull(ref, entry);
    if (opened === null) {
      unreadable++;
      continue;
    }
    const current = forChat(opened);
    const at = meta.last_editor?.at ?? '';
    const base = { ref, meta, id: entry.id, about: meta.about, at };
    if (!waitsForReview(ref.kind, meta)) {
      candidates.push({ ...base, text: current, ...(ref.kind === 'team' ? { saved_by: savedByLabel(meta.last_editor, at) } : {}) });
      continue;
    }
    let kept: ReturnType<typeof keptTextOf>;
    try {
      kept = keptTextOf(ref, entry, meta);
    } catch {
      unreadable++;
      continue;
    }
    if (kept === null) heldBack.push({ ...base, text: current, waiting: { text: current } });
    else candidates.push({ ...base, text: forChat(kept.text), waiting: { text: current }, saved_by: savedByLabel(kept.author, kept.at) });
  }
  return { candidates, heldBack, unreadable };
}

/** The memory's text, or null when no key of the vault's ring opens it. */
export function openedOrNull(ref: MemoryVaultRef, entry: EntryMeta): string | null {
  try {
    return openMemoryText(ref.vault, entry);
  } catch {
    return null;
  }
}

/** What a chat loads when it starts (M4.3): never throws; a vault it cannot read is skipped and counted. */
export function chatMemories(ports: MemoryPorts): ChatMemories {
  const out: ChatMemories = { vaults: [], count: 0, leftOut: 0, locked: closedSources(ports).length, unreadVaults: 0, unreadable: 0 };
  const read: Candidate[] = [];
  const readable: MemoryVaultRef[] = [];
  for (const { ref, only } of sourcesOf(ports)) {
    if (!ref.usable) {
      out.locked++;
      continue;
    }
    try {
      const { candidates, unreadable } = candidatesOf(ref, only);
      out.unreadable += unreadable;
      read.push(...candidates);
      readable.push(ref);
    } catch (err) {
      logSkipped('could not read the memories of a vault', err);
      out.unreadVaults++;
    }
  }
  const { loaded, leftOut } = cutAtCap(rankMemories(read, ports.uses.of));
  out.leftOut = leftOut;
  for (const ref of readable) {
    const memories = loaded.filter((c) => c.ref === ref).map(({ id, text, about, saved_by }) => ({ id, text, about, ...(saved_by ? { saved_by } : {}) }));
    if (memories.length === 0) continue;
    out.vaults.push({ vault: { id: ref.id, name: ref.name }, memories });
    out.count += memories.length;
  }
  return out;
}

export interface ListedMemory {
  id: string;
  vault: { id: string; name: string };
  about: MemoryAbout;
  text: string;
  saved_by: MemoryEditor;
  at: string;
  /** A chat that starts now loads it; false: left out by the load cap. */
  loaded: boolean;
  /** No use and no change for 180 days. */
  stale: boolean;
  /** A team memory an agent wrote or changed that no person kept yet: `text` is as it stands, chats load the last kept text, or none for a new one. */
  waiting_for_review: boolean;
}

export interface MemoryList {
  /** Most used first, then newest change. */
  memories: ListedMemory[];
  skipped_vaults: { id: string | null; name: string; reason: string }[];
  /** Memories no key of their vault's ring opens. */
  unreadable: number;
}

/** Whether a vault is the one `memory_list` was asked about; every vault when none was named. */
function listedVaultFilter(ports: MemoryPorts, vault: string | undefined): (v: { readonly id: string | null; readonly name: string }) => boolean {
  const wanted = vault?.trim() ?? '';
  if (wanted === '') return () => true;
  const named = (v: { readonly id: string | null; readonly name: string }) => v.id === wanted || v.name === wanted;
  if (!sourcesOf(ports).some(({ ref }) => named(ref)) && !closedSources(ports).some(named)) {
    throw new MemoryError('NOT_FOUND', `This chat loads no memories from a vault "${wanted}". memory_list with no vault lists every vault it loads from.`);
  }
  return named;
}

/**
 * Every memory the chat may load, optionally only those whose text holds each word of `query` and only those of
 * `vault` (an id or name). Only a lookup with a query counts as a use, of the memories it returns.
 */
export function listMemories(ports: MemoryPorts, args: { query?: string; vault?: string }): MemoryList {
  const words = (args.query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  const query = words.length > 0;
  const holdsWords = (text: string) => words.every((word) => text.toLowerCase().includes(word));
  const inVault = listedVaultFilter(ports, args.vault);
  const out: MemoryList = { memories: [], skipped_vaults: closedSources(ports).map(({ id, name }) => ({ id, name, reason: 'locked' })), unreadable: 0 };
  const read: Candidate[] = [];
  const heldBack: Candidate[] = [];
  for (const { ref, only } of sourcesOf(ports)) {
    if (!ref.usable) {
      out.skipped_vaults.push({ id: ref.id, name: ref.name, reason: 'locked' });
      continue;
    }
    const found = candidatesOf(ref, only);
    if (inVault(ref)) out.unreadable += found.unreadable;
    read.push(...found.candidates);
    heldBack.push(...found.heldBack);
  }
  const ranked = rankMemories(read, ports.uses.of);
  const loaded = new Set(cutAtCap(ranked).loaded.map((c) => c.id));
  const now = ports.now();
  for (const c of [...ranked, ...rankMemories(heldBack, ports.uses.of)]) {
    const shown = c.waiting?.text ?? c.text;
    if (!inVault(c.ref) || !holdsWords(shown)) continue;
    out.memories.push({
      id: c.id, vault: { id: c.ref.id, name: c.ref.name }, about: c.about, text: shown, saved_by: c.meta.author, at: c.at,
      loaded: loaded.has(c.id), stale: isStale(c.at, ports.uses.of(c.id), now), waiting_for_review: c.waiting !== undefined,
    });
  }
  if (query) ports.uses.record(out.memories.map((m) => m.id), now);
  return { ...out, skipped_vaults: out.skipped_vaults.filter(inVault) };
}

export interface FoundMemory {
  ref: MemoryVaultRef;
  entry: EntryMeta;
  meta: MemoryMeta;
}

/** Memory `id` in `ref`; null when the vault holds no such memory. A failed read throws. */
export function memoryIn(ref: MemoryVaultRef, id: string): FoundMemory | null {
  let entry: EntryMeta;
  try {
    entry = ref.vault.getEntryMeta(id);
  } catch (err) {
    if (isEntryNotFound(err)) return null;
    throw err;
  }
  const meta = isMemoryEntry(entry) ? readMemory(entry.config) : null;
  return meta && isWellFormedMemory(meta) ? { ref, entry, meta } : null;
}

/** Memory `id` in a usable vault the chat may load it from: its reach, or the home for a memory about the user. */
export function findMemory(ports: MemoryPorts, id: string): FoundMemory {
  for (const { ref, only } of sourcesOf(ports)) {
    const found = ref.usable ? memoryIn(ref, id) : null;
    if (found && (!only || found.meta.about === 'you')) return found;
  }
  throw new MemoryError('NOT_FOUND', `No memory with id ${id} in the vaults this chat can reach. memory_list lists them.`);
}

/** The memory's text, opened; a refusal when no key of its vault opens it, before anything is written. */
export function openedOrRefuse(found: FoundMemory): string {
  const opened = openedOrNull(found.ref, found.entry);
  if (opened === null) throw new MemoryError('UNREADABLE', `No key of the vault "${found.ref.name}" opens the memory ${found.entry.id}, so nothing was changed. Leave it out and try again.`);
  return opened;
}

/** Every memory is checked and opened before the first is deleted, so a refusal forgets none. */
export function forgetMemories(ports: MemoryPorts, args: { ids: readonly string[] }, editor: MemoryEditor): ForgottenChange[] {
  const found = [...new Set(args.ids)].map((id) => findMemory(ports, id));
  for (const { ref } of found) {
    const refused = agentRefusal(ports, ref, editor);
    if (refused) throw new MemoryError('TEAM_MEMORY_READ_ONLY', `Agents can't change the team memories in "${ref.name}": ${refused} Nothing was forgotten. Tell the user.`);
  }
  const planned = found.map((f) => ({ ...f, opened: openedOrRefuse(f) }));
  const changes = planned.map(({ ref, entry, meta, opened }): ForgottenChange => {
    const text = forAgent(opened);
    ref.vault.deleteEntry(entry.id);
    return {
      action: 'forgotten', vault: { id: ref.id, name: ref.name }, memory_id: entry.id, text, about: meta.about, author: meta.author, last_editor: meta.last_editor,
      ...(meta.reviewed_at !== undefined ? { reviewed_at: meta.reviewed_at } : {}), ...(text !== opened ? { masked: true as const } : {}),
    };
  });
  ports.uses.drop(changes.map((c) => c.memory_id));
  return changes;
}

const CHANGED_SINCE = 'This memory changed since this note, so Undo would lose that change. Change it in Settings, Memory instead.';
const GONE = 'This memory is gone already.';

function vaultOfChange(ports: MemoryPorts, roles: VaultRoles, change: Exclude<MemoryChange, TidiedChange>): MemoryVaultRef {
  const ref = sourcesOf(ports).map((s) => s.ref).find((r) => r.id === change.vault.id);
  if (!ref) throw new MemoryError('VAULT_NOT_OPEN', `The vault "${change.vault.name}" is not open. Open it to undo this.`);
  if (!ref.usable) throw new MemoryError('VAULT_LOCKED', `The vault "${change.vault.name}" is locked. Unlock it to undo this.`);
  if (!canWriteVault(ref, roles)) throw readOnlyRefusal(ref.name);
  return ref;
}

/** Undo of a note (KB contract section 5): the user's own action, so it asks nothing, but needs a role that may write a team vault. A tidy is undone whole or not at all. */
export function undoMemoryChange(ports: MemoryPorts, roles: VaultRoles, change: MemoryChange): void {
  planUndo(ports, roles, change)();
}

/** Checks that `change` can be undone now; the returned function undoes it. */
function planUndo(ports: MemoryPorts, roles: VaultRoles, change: MemoryChange): () => void {
  if (change.action === 'tidied') {
    const parts: MemoryChange[] = [...change.merged.flatMap((m) => (m.edit ? [m.edit, ...m.absorbed] : m.absorbed)), ...change.dropped];
    const steps = parts.map((part) => planUndo(ports, roles, part));
    return () => steps.forEach((step) => step());
  }
  const ref = vaultOfChange(ports, roles, change);
  if (change.action === 'forgotten') {
    if (change.masked) throw new MemoryError('SECRET_GONE', 'This memory held a secret in plain text, which was not kept when it was forgotten, so it cannot come back. Save it again.');
    const gone = [...referencedSecretIds(change.text)].filter((id) => !hasEntry(ref, id));
    if (gone.length > 0) throw new MemoryError('SECRET_GONE', 'This memory held a secret that was deleted with it, so it cannot come back. Save it again.');
    const id = uuidv4();
    return () => ref.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config: restoredConfig(ref.vault, id, change, ports.now()) });
  }
  const found = memoryIn(ref, change.memory_id);
  if (!found) throw new MemoryError('NOT_FOUND', GONE);
  if (found.meta.last_editor?.at !== change.at) throw new MemoryError('CHANGED_SINCE', CHANGED_SINCE);
  if (change.action === 'saved') return () => ref.vault.deleteEntry(found.entry.id);
  const before = textBefore(ref, found.entry, change.at);
  return () => {
    const next = revisedMemoryConfig(ref.vault, found.entry, { text: before, editor: DESKTOP_USER, at: ports.now(), reason: UNDO_REASON, kept: true });
    ref.vault.updateEntry(found.entry.id, { config: next });
    refreshOrphans(ref.vault, found.entry.id);
  };
}

/** A forgotten memory as it was: who saved it, who changed it last and when, and whether a person kept it. A note from before notes held that comes back kept, by its author, now. */
function restoredConfig(cipher: MemoryVaultRef['vault'], id: string, change: ForgottenChange, now: string): Record<string, unknown> {
  const { at, ...editor } = change.last_editor ?? { ...change.author, at: now };
  const config = newMemoryConfig(cipher, id, { text: change.text, about: change.about, editor, at, kept: change.last_editor === undefined });
  const reviewed = change.reviewed_at !== undefined ? { reviewed_at: change.reviewed_at } : {};
  return { ...config, [MEMORY_META_KEY]: { ...(config[MEMORY_META_KEY] as MemoryMeta), author: change.author, ...reviewed } };
}

/**
 * The memory's text just before the revision at `at`, opened from its own history: the note holds
 * only the masked text, so Undo of an edit takes the real one from the vault.
 */
export function textBefore(ref: MemoryVaultRef, entry: MemoryEntryRef, at: string): string {
  const prior = readMemoryHistory(entry.config).filter((r) => r.at < at).at(-1);
  if (!prior) throw new MemoryError('NO_EARLIER_TEXT', 'The earlier text of this memory is no longer in its history, so Undo cannot give it back. Change it in Settings, Memory instead.');
  try {
    return ref.vault.openText(prior.text, entry.id);
  } catch {
    throw new MemoryError('UNREADABLE', 'The earlier text of this memory cannot be opened, so Undo cannot give it back.');
  }
}

function hasEntry(ref: MemoryVaultRef, id: string): boolean {
  try {
    ref.vault.getEntryMeta(id);
    return true;
  } catch (err) {
    if (isEntryNotFound(err)) return false;
    throw err;
  }
}
