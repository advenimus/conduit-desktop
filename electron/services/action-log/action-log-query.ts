/**
 * What the Agent activity screen may see of the log: the signed-in account's records, only for
 * vaults that are open now (a locked vault's activity names its entries), newest first, a page at
 * a time, filtered by vault and agent.
 */

import type { ActionRecord } from './action-record.js';

export const PAGE_MAX = 100;
const PAGE_DEFAULT = 50;
/** The vault filter for actions taken while no vault was open. */
export const NO_VAULT = '';

export interface ActivityFilter {
  /** null: every vault. NO_VAULT: actions with no vault open. */
  readonly vaultId: string | null;
  /** null: every agent. '': agents that gave no name. */
  readonly agent: string | null;
  readonly offset: number;
  readonly limit: number;
}

export interface ActivityViewer {
  readonly userId: string | null;
  readonly openVaultIds: ReadonlySet<string>;
}

export interface ActivityPage {
  readonly items: readonly ActionRecord[];
  readonly total: number;
  /** Records of this account kept from view because their vault is locked. */
  readonly hiddenLocked: number;
  readonly vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly agents: readonly string[];
}

const agentKey = (r: ActionRecord) => r.agent.name ?? '';

function matches(r: ActionRecord, filter: ActivityFilter): boolean {
  if (filter.vaultId !== null && (r.vault?.id ?? NO_VAULT) !== filter.vaultId) return false;
  return filter.agent === null || agentKey(r) === filter.agent;
}

export function pageOfActivity(records: readonly ActionRecord[], filter: ActivityFilter, viewer: ActivityViewer): ActivityPage {
  const own = records.filter((r) => r.user_id === viewer.userId);
  const visible = own.filter((r) => r.vault === null || viewer.openVaultIds.has(r.vault.id));
  const newestFirst = [...visible].sort((a, b) => b.at - a.at);
  const shown = newestFirst.filter((r) => matches(r, filter));
  const vaults = new Map<string, string>();
  for (const r of newestFirst) if (r.vault && !vaults.has(r.vault.id)) vaults.set(r.vault.id, r.vault.name);
  return {
    items: shown.slice(filter.offset, filter.offset + filter.limit),
    total: shown.length,
    hiddenLocked: own.length - visible.length,
    vaults: [...vaults].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    agents: [...new Set(newestFirst.map(agentKey))].sort((a, b) => a.localeCompare(b)),
  };
}

const isWhole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v);

/** The filter the screen sent; anything unexpected reads as the whole first page. */
export function parseActivityFilter(raw: unknown): ActivityFilter {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    vaultId: typeof r.vault_id === 'string' ? r.vault_id : null,
    agent: typeof r.agent === 'string' ? r.agent : null,
    offset: isWhole(r.offset) && r.offset > 0 ? r.offset : 0,
    limit: isWhole(r.limit) ? Math.min(Math.max(r.limit, 1), PAGE_MAX) : PAGE_DEFAULT,
  };
}
