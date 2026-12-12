/**
 * The main-process memory module (spec M4.12): what a chat loads, and save, forget, list and Undo
 * for an agent in a chat. It reaches vaults through one narrow port: the open vaults the chat
 * reaches (with their lock state), the memory home and a clock. Memory text is opened only here.
 */

import { v4 as uuidv4 } from 'uuid';
export type { MemoryChange };
import { createPlannedSecrets, refreshOrphans, type SecretVault } from '../secrets/embedded-secrets.js';
import { convertSpans, forAgent, secretProblem } from './memory-secrets.js';
import type { EntryMeta } from '../vault/vault.js';
import { ADD_TO_REACH, chooseVault, listedVaults, OUT_OF_REACH_CODE, type VaultOption } from '../../ipc-server/vault-choice.js';
import { isMemoryEntry, MEMORY_NAME, memoryTextProblem, readMemory, type MemoryAbout, type MemoryChange, type MemoryEditor, type MemoryMeta } from './memory-model.js';
import { newMemoryConfig, openMemoryText, revisedMemoryConfig, type MemoryCipher } from './memory-seal.js';
import { UNDO_REASON } from '../knowledge/kb-revisions.js';
import { referencedSecretIds } from '../secrets/secret-refs.js';

export type MemoryVault = SecretVault & MemoryCipher & { isUnlocked(): boolean };

export interface MemoryVaultRef {
  readonly id: string;
  readonly name: string;
  readonly kind: 'personal' | 'team';
  readonly vault: MemoryVault;
  /** Unlocked and not soft-locked. */
  readonly usable: boolean;
}

/** A vault the chat may load from that is not open: a locked personal vault is closed. */
export interface ClosedVault {
  readonly id: string | null;
  readonly name: string;
}

/** The memory home: an open vault (maybe locked), a personal vault that is not open, or none. */
export type MemoryHome = { readonly kind: 'open'; readonly ref: MemoryVaultRef } | ({ readonly kind: 'closed' } & ClosedVault) | null;

export interface MemoryPorts {
  /** The open vaults the chat reaches, locked ones included. */
  vaults(): readonly MemoryVaultRef[];
  /** The vaults the chat chose that are not open. */
  unopened(): readonly { readonly id: string; readonly name: string }[];
  /** The personal vault that holds "about you" memories. */
  home(): MemoryHome;
  /** Every open vault, in reach or not: a memory may hold none of their saved secrets. */
  openVaults(): readonly MemoryVaultRef[];
  now(): string;
}

/** A refusal the agent reads: `code` as the other vault tools name theirs. */
export class MemoryError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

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
  status: 'saved' | 'saved_to_home_instead';
  /** Why the memory is not where the agent asked, for the agent to tell the user. */
  message?: string;
  /** What the chat's note shows and Undo reverses; null when nothing changed. */
  change: MemoryChange | null;
}

const optionOf = (ref: MemoryVaultRef): VaultOption => ({ id: ref.id, name: ref.name, lockReason: null, unlocked: ref.usable });

/** The usable memory home, or a refusal that names it. */
function homeOf(ports: MemoryPorts): MemoryVaultRef {
  const home = ports.home();
  if (home === null) throw new MemoryError('NO_MEMORY_HOME', 'There is no personal vault to keep memories about the user in.');
  if (home.kind === 'closed') throw new MemoryError('VAULT_NOT_OPEN', `The vault "${home.name}" that keeps memories about the user is not open. Ask the user to open it.`);
  if (!home.ref.usable) throw new MemoryError('VAULT_LOCKED', `The vault "${home.ref.name}" that keeps memories about the user is locked. Ask the user to unlock it.`);
  return home.ref;
}

function targetOf(ports: MemoryPorts, input: SaveInput): MemoryVaultRef {
  if (input.about === 'you') return homeOf(ports);
  const reach = ports.vaults();
  unopenedInReach(ports, input.vault);
  outsideReach(ports, reach, input.vault);
  const choice = chooseVault(input.vault, 'one', reach.map(optionOf));
  if (choice.kind === 'refused') throw new MemoryError(choice.code, choice.message);
  const chosen = choice.kind === 'named' ? reach.find((r) => r.id === choice.id) : undefined;
  if (!chosen) throw new MemoryError('VAULT_NOT_OPEN', 'No vault this chat can reach is open.');
  return chosen;
}

/** Refuses a named vault the chat chose that is not open: a closed personal vault is a locked one. */
function unopenedInReach(ports: MemoryPorts, requested: string | undefined): void {
  const name = requested?.trim() ?? '';
  const closed = name === '' ? undefined : ports.unopened().find((v) => v.id === name || v.name === name);
  if (closed && !ports.vaults().some((ref) => ref.id === name || ref.name === name)) {
    throw new MemoryError('VAULT_LOCKED', `The vault "${closed.name}" is locked. Ask the user to unlock it in Conduit.`);
  }
}

/** Refuses a named open vault the chat does not reach, naming it and the vaults the chat does reach. */
function outsideReach(ports: MemoryPorts, reach: readonly MemoryVaultRef[], requested: string | undefined): void {
  const name = requested?.trim() ?? '';
  const named = (ref: MemoryVaultRef) => ref.id === name || ref.name === name;
  if (name === '' || reach.some(named)) return;
  const outside = ports.openVaults().find(named);
  if (!outside) return;
  const reachable = reach.length === 0 ? 'none is open' : listedVaults(reach.map(optionOf));
  throw new MemoryError(OUT_OF_REACH_CODE, `This chat cannot reach the vault "${outside.name}". Vaults it can reach: ${reachable}. ${ADD_TO_REACH}`);
}

function text(input: SaveInput): string {
  const clean = input.text.trim();
  const problem = memoryTextProblem(clean);
  if (problem) throw new MemoryError('INVALID_ARGUMENT', problem);
  return clean;
}

/** The text as stored in `target`: checked for secrets, its `!!value!!` spans planned as vault secrets. */
function storedText(ports: MemoryPorts, target: MemoryVaultRef, memoryText: string) {
  const open = ports.openVaults().filter((r) => r.usable).map((r) => r.vault);
  const problem = secretProblem(memoryText, target.vault, target.name, open);
  if (problem) throw new MemoryError('SECRET_IN_MEMORY', problem);
  return convertSpans(memoryText);
}

export function saveMemory(ports: MemoryPorts, input: SaveInput, editor: MemoryEditor): SavedMemory {
  const memoryText = text(input);
  if ((input.replaces?.length ?? 0) > 1) {
    throw new MemoryError('INVALID_ARGUMENT', 'replaces takes one memory id: the memory to edit. Forget the others with memory_forget.');
  }
  const replaced = input.replaces?.[0];
  if (replaced !== undefined) {
    const found = findMemory(ports, replaced);
    if (!mayWrite(found.ref, editor)) return savedAtHome(ports, found.ref, memoryText, editor);
    return editMemory(ports, found, memoryText, input.about, editor);
  }
  const target = targetOf(ports, input);
  if (!mayWrite(target, editor)) return savedAtHome(ports, target, memoryText, editor);
  return created(ports, target, memoryText, input.about, editor, 'saved');
}

/** Until a team's switch is read (ticket 112), only people write team memories. */
const mayWrite = (ref: MemoryVaultRef, editor: MemoryEditor): boolean => ref.kind === 'personal' || editor.kind === 'user';

/** A save meant for `team` kept in the memory home instead, about the user and naming the team vault (M4.2). */
function savedAtHome(ports: MemoryPorts, team: MemoryVaultRef, memoryText: string, editor: MemoryEditor): SavedMemory {
  const home = homeOf(ports);
  const named = `About the team vault "${team.name}": ${memoryText}`;
  const problem = memoryTextProblem(named);
  if (problem) throw new MemoryError('INVALID_ARGUMENT', `${problem} This memory goes to the vault "${home.name}" with the team vault's name before it.`);
  const saved = created(ports, home, named, 'you', editor, 'saved_to_home_instead');
  const message = `The team vault "${team.name}" did not get this memory: agents can't save team memories there now. It was saved in "${home.name}" as a memory about the user. Tell the user the team did not get it.`;
  return { ...saved, message };
}

function created(ports: MemoryPorts, target: MemoryVaultRef, memoryText: string, about: MemoryAbout, editor: MemoryEditor, status: SavedMemory['status']): SavedMemory {
  const stored = storedText(ports, target, memoryText);
  const at = ports.now();
  const id = uuidv4();
  const config = newMemoryConfig(target.vault, { text: stored.text, about, editor, at, kept: keptOn(target, editor) });
  target.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config });
  createPlannedSecrets(target.vault, id, stored.planned);
  const vault = labelOf(target);
  return { id, vault, about, status, change: { action: 'saved', vault, memory_id: id, text: stored.text, at } };
}

/** Personal memories, and memories a person writes, wait for no review (M4.5). */
const keptOn = (ref: MemoryVaultRef, editor: MemoryEditor): boolean => ref.kind === 'personal' || editor.kind === 'user';
const labelOf = (ref: MemoryVaultRef) => ({ id: ref.id, name: ref.name });

function editMemory(ports: MemoryPorts, found: FoundMemory, memoryText: string, about: MemoryAbout, editor: MemoryEditor): SavedMemory {
  const { ref, entry, meta } = found;
  const vault = labelOf(ref);
  const before = openMemoryText(ref.vault, entry.config);
  const stored = storedText(ports, ref, memoryText);
  const config = { ...entry.config, memory: { ...meta, about } };
  const at = ports.now();
  const next = revisedMemoryConfig(ref.vault, config, { text: stored.text, editor, at, kept: keptOn(ref, editor) });
  if (next === config && about === meta.about) return { id: entry.id, vault, about, status: 'saved', change: null };
  createPlannedSecrets(ref.vault, entry.id, stored.planned);
  ref.vault.updateEntry(entry.id, { config: next });
  refreshOrphans(ref.vault, entry.id);
  const change: MemoryChange | null = next === config ? null : { action: 'edited', vault, memory_id: entry.id, text: stored.text, at, before };
  return { id: entry.id, vault, about, status: 'saved', change };
}

export interface LoadedMemory {
  id: string;
  text: string;
  about: MemoryAbout;
}

export interface ChatMemories {
  /** Each vault with its memories, in the order the chat gets them. */
  vaults: { vault: { id: string; name: string }; memories: LoadedMemory[] }[];
  count: number;
  /** Vaults in reach that are locked, or could not be read at all: their memories are not loaded. */
  locked: number;
  /** Memories no key of their vault's ring opens: left out, never deleted. */
  unreadable: number;
}

/** The memories of one vault, opened, newest change first; `onlyAboutYou` for a home outside the reach. */
function memoryEntriesOf(ref: MemoryVaultRef, onlyAboutYou: boolean): { entry: EntryMeta; meta: MemoryMeta }[] {
  const at = (meta: MemoryMeta) => meta.last_editor?.at ?? '';
  return ref.vault.listEntries()
    .filter(isMemoryEntry)
    .map((entry) => ({ entry, meta: readMemory(entry.config)! }))
    .filter(({ meta }) => !onlyAboutYou || meta.about === 'you')
    .sort((a, b) => (at(a.meta) < at(b.meta) ? 1 : at(a.meta) > at(b.meta) ? -1 : 0));
}

/** The memories of one vault that open, and how many do not. */
function memoriesOf(ref: MemoryVaultRef, onlyAboutYou: boolean): { memories: LoadedMemory[]; unreadable: number } {
  const memories: LoadedMemory[] = [];
  let unreadable = 0;
  for (const { entry, meta } of memoryEntriesOf(ref, onlyAboutYou)) {
    const text = openedOrNull(ref, entry);
    if (text === null) unreadable++;
    else memories.push({ id: entry.id, text: forAgent(text), about: meta.about });
  }
  return { memories, unreadable };
}

/** The memory's text, or null when no key of the vault's ring opens it. */
function openedOrNull(ref: MemoryVaultRef, entry: EntryMeta): string | null {
  try {
    return openMemoryText(ref.vault, entry.config);
  } catch {
    return null;
  }
}

/** The vaults a chat reads memories from: its reach, plus the home's "about you" memories when the home is outside it. */
function sourcesOf(ports: MemoryPorts): { ref: MemoryVaultRef; only: boolean }[] {
  const reach = ports.vaults().map((ref) => ({ ref, only: false }));
  const home = ports.home();
  if (home?.kind !== 'open' || reach.some(({ ref }) => ref.id === home.ref.id)) return reach;
  return [...reach, { ref: home.ref, only: true }];
}

/** The vaults a chat would read memories from that are not open: chosen ones, and the home; each once. */
function closedSources(ports: MemoryPorts): ClosedVault[] {
  const chosen: ClosedVault[] = [...ports.unopened()];
  const home = ports.home();
  if (home?.kind !== 'closed' || (home.id !== null && chosen.some((v) => v.id === home.id))) return chosen;
  return [...chosen, { id: home.id, name: home.name }];
}

/** What a chat loads when it starts (M4.3): never throws; a vault it cannot read is skipped and counted. */
export function chatMemories(ports: MemoryPorts): ChatMemories {
  const out: ChatMemories = { vaults: [], count: 0, locked: closedSources(ports).length, unreadable: 0 };
  for (const { ref, only } of sourcesOf(ports)) {
    if (!ref.usable) {
      out.locked++;
      continue;
    }
    let read: { memories: LoadedMemory[]; unreadable: number };
    try {
      read = memoriesOf(ref, only);
    } catch {
      // A vault that cannot be read at all is skipped like a locked one (M4.3).
      out.locked++;
      continue;
    }
    out.unreadable += read.unreadable;
    const { memories } = read;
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
}

export interface MemoryList {
  memories: ListedMemory[];
  skipped_vaults: { id: string | null; name: string; reason: string }[];
  /** Memories no key of their vault's ring opens. */
  unreadable: number;
}

/** Every memory the chat may load, optionally only those whose text holds `query`. */
export function listMemories(ports: MemoryPorts, args: { query?: string }): MemoryList {
  const query = args.query?.trim().toLowerCase() ?? '';
  const out: MemoryList = { memories: [], skipped_vaults: closedSources(ports).map(({ id, name }) => ({ id, name, reason: 'locked' })), unreadable: 0 };
  for (const { ref, only } of sourcesOf(ports)) {
    if (!ref.usable) {
      out.skipped_vaults.push({ id: ref.id, name: ref.name, reason: 'locked' });
      continue;
    }
    for (const { entry, meta } of memoryEntriesOf(ref, only)) {
      const opened = openedOrNull(ref, entry);
      if (opened === null) {
        out.unreadable++;
        continue;
      }
      const text = forAgent(opened);
      if (query && !text.toLowerCase().includes(query)) continue;
      out.memories.push({ id: entry.id, vault: { id: ref.id, name: ref.name }, about: meta.about, text, saved_by: meta.author, at: meta.last_editor.at });
    }
  }
  return out;
}


interface FoundMemory {
  ref: MemoryVaultRef;
  entry: EntryMeta;
  meta: MemoryMeta;
}

function memoryIn(ref: MemoryVaultRef, id: string): FoundMemory | null {
  let entry: EntryMeta;
  try {
    entry = ref.vault.getEntryMeta(id);
  } catch {
    return null;
  }
  const meta = isMemoryEntry(entry) ? readMemory(entry.config) : null;
  return meta ? { ref, entry, meta } : null;
}

/** The usable vault of the chat (or the home) that holds memory `id`. */
function findMemory(ports: MemoryPorts, id: string): FoundMemory {
  for (const { ref } of sourcesOf(ports)) {
    const found = ref.usable ? memoryIn(ref, id) : null;
    if (found) return found;
  }
  throw new MemoryError('NOT_FOUND', `No memory with id ${id} in the vaults this chat can reach. memory_list lists them.`);
}

export function forgetMemories(ports: MemoryPorts, args: { ids: readonly string[] }): MemoryChange[] {
  const found = args.ids.map((id) => findMemory(ports, id));
  return found.map(({ ref, entry, meta }) => {
    const text = openMemoryText(ref.vault, entry.config);
    ref.vault.deleteEntry(entry.id);
    return { action: 'forgotten', vault: { id: ref.id, name: ref.name }, memory_id: entry.id, text, about: meta.about, author: meta.author };
  });
}

const USER: MemoryEditor = { kind: 'user', device: 'desktop' };
const CHANGED_SINCE = 'This memory changed since this note, so Undo would lose that change. Change it in Settings, Memory instead.';
const GONE = 'This memory is gone already.';

function vaultOfChange(ports: MemoryPorts, change: MemoryChange): MemoryVaultRef {
  const ref = sourcesOf(ports).map((s) => s.ref).find((r) => r.id === change.vault.id);
  if (!ref) throw new MemoryError('VAULT_NOT_OPEN', `The vault "${change.vault.name}" is not open. Open it to undo this.`);
  if (!ref.usable) throw new MemoryError('VAULT_LOCKED', `The vault "${change.vault.name}" is locked. Unlock it to undo this.`);
  return ref;
}

/** Undo of a note (KB contract section 5): the user's own action, so it asks nothing. */
export function undoMemoryChange(ports: MemoryPorts, change: MemoryChange): void {
  const ref = vaultOfChange(ports, change);
  if (change.action === 'forgotten') {
    const gone = [...referencedSecretIds(change.text)].filter((id) => !hasEntry(ref, id));
    if (gone.length > 0) throw new MemoryError('SECRET_GONE', 'This memory held a secret that was deleted with it, so it cannot come back. Save it again.');
    const at = ports.now();
    const config = newMemoryConfig(ref.vault, { text: change.text, about: change.about, editor: change.author, at, kept: true });
    const meta = config.memory as MemoryMeta;
    ref.vault.createEntry({
      id: uuidv4(), name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [],
      config: { ...config, memory: { ...meta, last_editor: { ...USER, at } } },
    });
    return;
  }
  const found = memoryIn(ref, change.memory_id);
  if (!found) throw new MemoryError('NOT_FOUND', GONE);
  if (found.meta.last_editor?.at !== change.at) throw new MemoryError('CHANGED_SINCE', CHANGED_SINCE);
  if (change.action === 'saved') {
    ref.vault.deleteEntry(found.entry.id);
    return;
  }
  const next = revisedMemoryConfig(ref.vault, found.entry.config, { text: change.before, editor: USER, at: ports.now(), reason: UNDO_REASON, kept: true });
  ref.vault.updateEntry(found.entry.id, { config: next });
  refreshOrphans(ref.vault, found.entry.id);
}

function hasEntry(ref: MemoryVaultRef, id: string): boolean {
  try {
    ref.vault.getEntryMeta(id);
    return true;
  } catch {
    return false;
  }
}
