/**
 * Who may save where, and which vaults a chat reads (spec M4.2, M4.3, M4.4): the memory home, the
 * chat's reach, locked and closed vaults, and team vaults. The memory module's security checks.
 */

import type { SecretVault } from '../secrets/embedded-secrets.js';
import { ADD_TO_REACH, chooseVault, listedVaults, OUT_OF_REACH_CODE, type VaultOption } from '../../ipc-server/vault-choice.js';
import type { MemoryAbout, MemoryEditor } from './memory-model.js';
import type { MemoryCipher } from './memory-seal.js';
import type { MemoryUses } from './memory-uses.js';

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
  /** How often each memory was used on this computer. */
  uses: MemoryUses;
  now(): string;
}

/** A refusal the agent reads: `code` as the other vault tools name theirs. */
export class MemoryError extends Error {
  constructor(readonly code: string, message: string) {
    super(message);
  }
}

const optionOf = (ref: MemoryVaultRef): VaultOption => ({ id: ref.id, name: ref.name, lockReason: null, unlocked: ref.usable });

/** The usable memory home, or a refusal that names it. */
export function homeOf(ports: MemoryPorts): MemoryVaultRef {
  const home = ports.home();
  if (home === null) throw new MemoryError('NO_MEMORY_HOME', 'There is no personal vault to keep memories about the user in.');
  if (home.kind === 'closed') throw new MemoryError('VAULT_NOT_OPEN', `The vault "${home.name}" that keeps memories about the user is not open. Ask the user to open it.`);
  if (!home.ref.usable) throw new MemoryError('VAULT_LOCKED', `The vault "${home.ref.name}" that keeps memories about the user is locked. Ask the user to unlock it.`);
  return home.ref;
}

/** The vault a new memory lands in, or a refusal that names the vault. */
export function landingVault(ports: MemoryPorts, input: { about: MemoryAbout; vault?: string }): MemoryVaultRef {
  if (input.about === 'you') return homeOf(ports);
  const reach = ports.vaults();
  const requested = input.vault?.trim() ?? '';
  if (requested !== '' && !reach.some(isNamed(requested))) refuseUnreachable(ports, reach, requested);
  const choice = chooseVault(input.vault, 'one', reach.map(optionOf));
  if (choice.kind === 'refused') throw new MemoryError(choice.code, choice.message);
  if (choice.kind !== 'named') throw new MemoryError('VAULT_NOT_OPEN', 'No vault this chat can reach is open.');
  return reach.find((r) => r.id === choice.id)!;
}

const isNamed = (requested: string) => (v: { readonly id: string; readonly name: string }): boolean => v.id === requested || v.name === requested;

/**
 * A named vault outside the chat's open reach: one it chose that is closed is locked (a locked
 * personal vault is closed); an open one it does not reach is refused with the vaults it does.
 */
function refuseUnreachable(ports: MemoryPorts, reach: readonly MemoryVaultRef[], requested: string): void {
  const closed = ports.unopened().find(isNamed(requested));
  if (closed) throw new MemoryError('VAULT_LOCKED', `The vault "${closed.name}" is locked. Ask the user to unlock it in Conduit.`);
  const outside = ports.openVaults().find(isNamed(requested));
  if (!outside) return;
  const reachable = reach.length === 0 ? 'none is open' : listedVaults(reach.map(optionOf));
  throw new MemoryError(OUT_OF_REACH_CODE, `This chat cannot reach the vault "${outside.name}". Vaults it can reach: ${reachable}. ${ADD_TO_REACH}`);
}

/** Until a team's switch is read (ticket 112), only people write team memories. */
export const mayWrite = (ref: MemoryVaultRef, editor: MemoryEditor): boolean => ref.kind === 'personal' || editor.kind === 'user';

/** The vaults a chat reads memories from: its reach, plus the home's "about you" memories when the home is outside it. */
export function sourcesOf(ports: MemoryPorts): { ref: MemoryVaultRef; only: boolean }[] {
  const reach = ports.vaults().map((ref) => ({ ref, only: false }));
  const home = ports.home();
  if (home?.kind !== 'open' || reach.some(({ ref }) => ref.id === home.ref.id)) return reach;
  return [...reach, { ref: home.ref, only: true }];
}

/** The vaults a chat would read memories from that are not open: chosen ones, and the home; each once. */
export function closedSources(ports: MemoryPorts): ClosedVault[] {
  const chosen: ClosedVault[] = [...ports.unopened()];
  const home = ports.home();
  if (home?.kind !== 'closed' || chosen.some((v) => v.id === home.id)) return chosen;
  return [...chosen, { id: home.id, name: home.name }];
}

