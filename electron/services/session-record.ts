/**
 * The one record of every open session: what it connects to and where it came from (the vault,
 * the entry and who opened it). Every place that opens a session registers it here.
 */

import type { AgentIdentity } from '../ipc-server/session-claims.js';
import type { OpenVaultKind } from './open-vaults.js';

/** A vault by its id in the open-vault registry: a personal vault's sync lineage id, a team vault's id. */
export interface SessionVault {
  readonly kind: OpenVaultKind;
  readonly vaultId: string;
}

export type SessionOpener =
  | { readonly kind: 'manual' }
  /** agent is null when the caller sent no identity (older MCP builds, direct socket callers). */
  | { readonly kind: 'external_agent'; readonly agent: AgentIdentity | null };

export interface SessionOrigin {
  /** The vault it was opened from; null when it uses none (a local shell, a server typed in by hand). */
  readonly vault: SessionVault | null;
  /** The entry it was opened from; null for a local shell or a server typed in by hand. */
  readonly entryId: string | null;
  readonly openedBy: SessionOpener;
}

export const MANUAL: SessionOpener = Object.freeze({ kind: 'manual' });

export function externalAgent(agent: AgentIdentity | null): SessionOpener {
  return { kind: 'external_agent', agent };
}

export interface SessionRecord {
  session_id: string;
  name: string;
  connection_type: string;
  host: string | null;
  port: number | null;
  status: 'connected' | 'disconnected';
  created_at: number;
  /** RD Gateway entry an RDP session goes through; the same host behind another gateway is another machine. */
  gateway_id?: string;
  origin: SessionOrigin;
}

/** Kinds that other managers already count as busy sessions, so they are not counted again as jobs. */
const NOT_JOBS: ReadonlySet<string> = new Set(['web', 'command']);

export function isJobRecord(record: Pick<SessionRecord, 'connection_type'>): boolean {
  return !NOT_JOBS.has(record.connection_type);
}

export class SessionRegistry {
  private readonly records = new Map<string, SessionRecord>();
  private readonly listeners: (() => void)[] = [];

  /** Called after every session that is recorded or removed. */
  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }

  register(record: SessionRecord): void {
    this.records.set(record.session_id, record);
    this.changed();
  }

  get(sessionId: string): SessionRecord | undefined {
    return this.records.get(sessionId);
  }

  has(sessionId: string): boolean {
    return this.records.has(sessionId);
  }

  delete(sessionId: string): boolean {
    const deleted = this.records.delete(sessionId);
    if (deleted) this.changed();
    return deleted;
  }

  values(): IterableIterator<SessionRecord> {
    return this.records.values();
  }

  clear(): void {
    if (this.records.size === 0) return;
    this.records.clear();
    this.changed();
  }

  get size(): number {
    return this.records.size;
  }

  jobCount(): number {
    return [...this.records.values()].filter(isJobRecord).length;
  }
}

export interface OpenVaultSource {
  readonly vault: { isUnlocked(): boolean };
  readonly teamVaultManager: { getActiveVaultId(): string | null };
  readonly openVaults: { list(kind?: OpenVaultKind): readonly { readonly id: string; readonly vault: unknown }[] };
}

/**
 * The vault the single-vault tools act on: the team vault in front, else the selected personal
 * vault when it is unlocked and held in the registry (not while it is still opening). With
 * several personal vaults open, never another one.
 */
export function openVaultOf(state: OpenVaultSource): SessionVault | null {
  const teamVaultId = state.teamVaultManager.getActiveVaultId();
  if (teamVaultId) return { kind: 'team', vaultId: teamVaultId };
  if (!state.vault.isUnlocked()) return null;
  const personal = state.openVaults.list('personal').find((o) => o.vault === state.vault);
  return personal ? { kind: 'personal', vaultId: personal.id } : null;
}

export function originOf(state: OpenVaultSource, entryId: string | null, openedBy: SessionOpener): SessionOrigin {
  return { vault: openVaultOf(state), entryId, openedBy };
}

export function webSessionRecord(sessionId: string, url: string, origin: SessionOrigin, now = Date.now()): SessionRecord {
  let hostname = url;
  try { hostname = new URL(url).hostname; } catch { /* use raw url */ }
  return {
    session_id: sessionId,
    name: `Web ${hostname}`,
    connection_type: 'web',
    host: url,
    port: null,
    status: 'connected',
    created_at: now,
    origin,
  };
}

export function commandSessionRecord(sessionId: string, name: string, origin: SessionOrigin, now = Date.now()): SessionRecord {
  return {
    session_id: sessionId,
    name,
    connection_type: 'command',
    host: null,
    port: null,
    status: 'connected',
    created_at: now,
    origin,
  };
}
