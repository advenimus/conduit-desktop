/**
 * The one record of every open session: what it connects to and where it came from (the vault,
 * the entry and who opened it). Every place that opens a session registers it here; it leaves when its
 * manager reports the session ended (session-ends.ts), whatever ended it.
 */

import type { AgentIdentity } from '../ipc-server/session-claims.js';
import type { OpenVaultKind } from './open-vaults.js';
import { currentChat, type ChatRef } from './request-caller.js';

/** A vault by its id in the open-vault registry: a personal vault's sync lineage id, a team vault's id. */
export interface SessionVault {
  readonly kind: OpenVaultKind;
  readonly vaultId: string;
}

export type SessionOpener =
  | { readonly kind: 'manual' }
  /** agent is null when the caller sent no identity (older MCP builds, direct socket callers). */
  | { readonly kind: 'external_agent'; readonly agent: AgentIdentity | null }
  /** One of Conduit's own chats, which owns the session: no other chat or agent acts in it. */
  | { readonly kind: 'chat'; readonly chat: ChatRef; readonly agent: AgentIdentity | null };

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

/** Who opens a session for the MCP request being served: the chat that sent it, else an external agent. */
export function agentOpener(agent: AgentIdentity | null): SessionOpener {
  const chat = currentChat();
  return chat ? { kind: 'chat', chat: { id: chat.id, name: chat.name }, agent } : externalAgent(agent);
}

/** The chat that owns a session; null for a manual session or an external agent's. */
export function owningChat(record: Pick<SessionRecord, 'origin'>): ChatRef | null {
  const openedBy = record.origin.openedBy;
  return openedBy.kind === 'chat' ? openedBy.chat : null;
}

/** True when the agent that sends a request opened the session (a chat's MCP server is its agent). */
export function openedByAgent(openedBy: SessionOpener | undefined, agent: AgentIdentity | null): boolean {
  return !!agent && openedBy !== undefined && openedBy.kind !== 'manual' && openedBy.agent?.id === agent.id;
}

export interface SessionRecord {
  session_id: string;
  name: string;
  connection_type: string;
  host: string | null;
  port: number | null;
  /** Always connected: a session that ends leaves the record. */
  status: 'connected';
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

/** From a record made by `reassign` to the record its session was opened with. */
const openingRecords = new WeakMap<object, object>();

/**
 * The object that stands for the open session itself: the same one when the session gets a new owner,
 * another one for a new session under the same id. For what has to last as long as the session does.
 */
export function sessionKey(record: object): object {
  return openingRecords.get(record) ?? record;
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

  /**
   * The session now belongs to `openedBy`; it is recorded anew, so its old owner's hold on it ends.
   * What belongs to the session and not to its owner goes by `sessionKey`.
   */
  reassign(sessionId: string, openedBy: SessionOpener): void {
    const record = this.records.get(sessionId);
    if (!record) return;
    const reassigned: SessionRecord = { ...record, origin: { ...record.origin, openedBy } };
    openingRecords.set(reassigned, sessionKey(record));
    this.register(reassigned);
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

/** A web page's session, named after the entry it was opened from, else after its host. */
export function webSessionRecord(sessionId: string, url: string, origin: SessionOrigin, now = Date.now(), entryName: string | null = null): SessionRecord {
  let hostname = url;
  try { hostname = new URL(url).hostname; } catch { /* use raw url */ }
  return {
    session_id: sessionId,
    name: entryName ?? `Web ${hostname}`,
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
