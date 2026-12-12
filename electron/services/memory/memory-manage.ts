/**
 * The user's own changes to memories in Settings, Memory (spec M4.7): edit, delete and move. They
 * are the user's actions, so nothing asks an agent's approval; a vault the user can only read, or
 * that is locked, refuses them. Text is opened and sealed here, in the main process.
 */

import { v4 as uuidv4 } from 'uuid';
import { createPlannedSecrets, ownedSecrets } from '../secrets/embedded-secrets.js';
import { formatSecretRef, parseRefs } from '../secrets/secret-refs.js';
import { MEMORY_NAME, type MemoryAbout, type MemoryEditor, type MemoryMeta } from './memory-model.js';
import { canWriteVault, type VaultRoles } from './memory-overview.js';
import { newMemoryConfig, openMemoryText } from './memory-seal.js';
import { MemoryError, memoryIn, saveMemory, type MemoryPorts, type MemoryVaultRef } from './memory-store.js';

const USER: MemoryEditor = { kind: 'user', device: 'desktop' };

export interface MemoryTarget {
  vaultId: string;
  memoryId: string;
}

const READ_ONLY = (name: string) => new MemoryError('READ_ONLY', `You can only read the vault "${name}", so its memories can't be changed here.`);

function openRef(ports: MemoryPorts, vaultId: string): MemoryVaultRef {
  const ref = ports.openVaults().find((r) => r.id === vaultId);
  if (!ref) throw new MemoryError('VAULT_NOT_OPEN', 'That vault is not open. Open it first.');
  if (!ref.usable) throw new MemoryError('VAULT_LOCKED', `The vault "${ref.name}" is locked. Unlock it first.`);
  return ref;
}

function locate(ports: MemoryPorts, roles: VaultRoles, { vaultId, memoryId }: MemoryTarget) {
  const ref = openRef(ports, vaultId);
  if (!canWriteVault(ref, roles)) throw READ_ONLY(ref.name);
  const found = memoryIn(ref, memoryId);
  if (!found) throw new MemoryError('NOT_FOUND', 'This memory is gone already.');
  return found;
}

/** The user's edit: a new revision in the memory's own history, written as the user. */
export function editMemory(ports: MemoryPorts, roles: VaultRoles, input: MemoryTarget & { text: string }): void {
  const { meta } = locate(ports, roles, input);
  saveMemory(ports, { text: input.text, about: meta.about, replaces: [input.memoryId] }, USER);
}

/** Deletes the memory; the secrets it owns go with it. */
export function deleteMemory(ports: MemoryPorts, roles: VaultRoles, input: MemoryTarget): void {
  const { ref, entry } = locate(ports, roles, input);
  ref.vault.deleteEntry(entry.id);
}

interface Rewritten {
  text: string;
  /** The memory's secrets in the old vault, by their new ids. */
  secrets: { id: string; label: string; value: string }[];
}

/** The text with each ref to a secret the memory owns pointed at a new id; any other ref cannot move. */
function withNewSecretIds(source: MemoryVaultRef, memoryId: string, text: string): Rewritten {
  const owned = new Map(ownedSecrets(source.vault, memoryId).map((s) => [s.id, s]));
  const fresh = new Map<string, string>();
  let out = text;
  for (const ref of [...parseRefs(text)].reverse()) {
    if (ref.kind !== 'secret' || ref.pending || !owned.has(ref.id)) {
      throw new MemoryError('REF_CANNOT_MOVE', 'This memory points to another entry of its vault, which could not be found in the other vault. Edit the memory to remove the reference, then move it.');
    }
    if (!fresh.has(ref.id)) fresh.set(ref.id, uuidv4());
    out = out.slice(0, ref.start) + formatSecretRef(fresh.get(ref.id)!, ref.label) + out.slice(ref.end);
  }
  const secrets = [...fresh].map(([oldId, id]) => ({ id, label: owned.get(oldId)!.name, value: source.vault.getEntry(oldId).password ?? '' }));
  return { text: out, secrets };
}

/** A moved memory is about its new vault, except one about the user that lands in the memory home. */
function aboutAfterMove(ports: MemoryPorts, meta: MemoryMeta, target: MemoryVaultRef): MemoryAbout {
  if (meta.about !== 'you') return 'vault';
  const home = ports.home();
  return home?.kind === 'open' && home.ref.id === target.id ? 'you' : 'vault';
}

/**
 * Moves a memory to a vault the user can write: the text is sealed again with the target's key, its
 * secrets move with it under new ids and its refs are rewritten. Who saved it and when stay as they were; a move starts a new history. The
 * source memory goes only after the target holds everything.
 */
export function moveMemory(ports: MemoryPorts, roles: VaultRoles, input: MemoryTarget & { targetVaultId: string }): { id: string; vault: { id: string; name: string } } {
  const { ref: source, entry, meta } = locate(ports, roles, input);
  if (input.targetVaultId === source.id) throw new MemoryError('INVALID_ARGUMENT', 'This memory is in that vault already.');
  const target = openRef(ports, input.targetVaultId);
  if (!canWriteVault(target, roles)) throw READ_ONLY(target.name);

  const moved = withNewSecretIds(source, entry.id, openMemoryText(source.vault, entry.config));
  const id = uuidv4();
  const { at, ...lastEditor } = meta.last_editor;
  const config = newMemoryConfig(target.vault, { text: moved.text, about: aboutAfterMove(ports, meta, target), editor: lastEditor, at, kept: true });
  const written = { ...config, memory: { ...(config.memory as MemoryMeta), author: meta.author } };
  try {
    target.vault.createEntry({ id, name: MEMORY_NAME, entry_type: 'document', notes: null, tags: [], config: written });
    createPlannedSecrets(target.vault, id, moved.secrets);
  } catch (err) {
    abandon(target, id);
    throw err;
  }
  source.vault.deleteEntry(entry.id);
  return { id, vault: { id: target.id, name: target.name } };
}

/** Removes a half-written memory and its secrets from the target; the failure that caused it is the one reported. */
function abandon(target: MemoryVaultRef, id: string): void {
  try {
    target.vault.deleteEntry(id);
  } catch {
    // The entry was never created: nothing to remove.
  }
}
