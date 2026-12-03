/**
 * The phones paired to the signed-in account, as Settings, Remotes shows them: each with its host
 * and when it was last used, this computer's first. Removing one works for any host of the account:
 * the server ends the pairing, the relay is asked to cut its link at once, and this computer drops
 * the link and its keys if it holds them.
 */

import type { RpcResult } from '../pairing/pairing-service.js';

export interface RemoteRow {
  readonly id: string;
  readonly hostId: string;
  readonly hostName: string | null;
  readonly remoteName: string | null;
  readonly pairedAt: number;
  readonly lastUsedAt: number | null;
  readonly thisHost: boolean;
}

export interface RemotesDeps {
  account(): string | null;
  hostId(): Promise<string>;
  deviceName(): string;
  /** The account's active pairings, as the server keeps them. */
  rows(): Promise<{ data: unknown; error: { code: string; message: string } | null }>;
  rpc(fn: string, args: Record<string, unknown>): Promise<RpcResult>;
  /** Asks the relay to cut a removed link now; resolves with its HTTP status. */
  revoke(linkId: string): Promise<number>;
  afterRemove(linkId: string): Promise<void>;
}

export interface Remotes {
  list(): Promise<{ remotes: RemoteRow[] }>;
  remove(id: string): Promise<void>;
}

const CUT = 204;
const LIST_FAILED = "Couldn't load your paired phones. Check your connection and try again.";
const REMOVE_FAILED = "Couldn't remove the phone. Check your connection and try again.";

const nameOf = (raw: unknown): string | null | undefined => (raw === null ? null : typeof raw === 'string' ? raw : undefined);
const timeOf = (raw: unknown): number | null => (typeof raw === 'string' && !Number.isNaN(Date.parse(raw)) ? Date.parse(raw) : null);
const kindOf = (err: unknown): string => (err instanceof Error ? err.name : 'Error');

function toRow(raw: unknown, here: string): RemoteRow | null {
  const r = (raw ?? {}) as Record<string, unknown>;
  const hostName = nameOf(r.host_name);
  const remoteName = nameOf(r.remote_name);
  const pairedAt = timeOf(r.created_at);
  if (r.status !== 'active' || typeof r.id !== 'string' || typeof r.host_id !== 'string') return null;
  if (hostName === undefined || remoteName === undefined || pairedAt === null) return null;
  return { id: r.id, hostId: r.host_id, hostName, remoteName, pairedAt, lastUsedAt: timeOf(r.last_used_at), thisHost: r.host_id === here };
}

function order(a: RemoteRow, b: RemoteRow): number {
  if (a.thisHost !== b.thisHost) return a.thisHost ? -1 : 1;
  return (b.lastUsedAt ?? 0) - (a.lastUsedAt ?? 0);
}

export function createRemotes(deps: RemotesDeps): Remotes {
  async function rows(): Promise<unknown[]> {
    let answer: Awaited<ReturnType<RemotesDeps['rows']>>;
    try {
      answer = await deps.rows();
    } catch (err) {
      console.warn('[remote] could not list paired phones', { code: kindOf(err) });
      throw new Error(LIST_FAILED);
    }
    if (answer.error || !Array.isArray(answer.data)) {
      console.warn('[remote] could not list paired phones', { code: answer.error?.code ?? 'bad-answer' });
      throw new Error(LIST_FAILED);
    }
    return answer.data;
  }

  async function revoke(id: string): Promise<void> {
    const status = await deps.revoke(id).catch((err: unknown) => kindOf(err));
    if (status !== CUT) console.warn('[remote] the relay did not cut a removed phone at once', { status });
  }

  return {
    async list() {
      if (deps.account() === null) throw new Error('Sign in to see your paired phones.');
      const here = await deps.hostId();
      const remotes = (await rows()).map((raw) => toRow(raw, here)).filter((r): r is RemoteRow => r !== null);
      return { remotes: remotes.sort(order) };
    },

    async remove(id) {
      if (deps.account() === null) throw new Error('Sign in to remove a paired phone.');
      const result = await deps.rpc('pairing_remove', { p_id: id, p_device_name: deps.deviceName() }).catch(
        (err: unknown): RpcResult => ({ data: null, error: { code: kindOf(err), message: '' } }),
      );
      if (result.error) {
        console.warn('[remote] removing a paired phone failed', { code: result.error.code });
        throw new Error(REMOVE_FAILED);
      }
      await revoke(id);
      await deps.afterRemove(id);
    },
  };
}
