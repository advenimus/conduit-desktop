/**
 * What the Agent activity view may see of the log: the signed-in account's records, only for
 * vaults that are open now (a locked vault's activity names its entries), newest first, a page at
 * a time, filtered by vault, agent, provider, outcome, kind, chat and words.
 */

import type { ChatProvider } from '../chats/chat-events.js';
import type { ActionRecord } from './action-record.js';
import {
  ACTIVITY_KINDS,
  ACTIVITY_OUTCOMES,
  kindsOf,
  outcomeOf,
  searchText,
  wasAsked,
  type ActivityKind,
  type ActivityOutcome,
} from './activity-kinds.js';

export const PAGE_MAX = 200;
const PAGE_DEFAULT = 50;
const SEARCH_MAX = 200;
/** The vault filter for actions taken while no vault was open. */
export const NO_VAULT = '';
const PROVIDERS: readonly ChatProvider[] = ['claude', 'codex'];

export interface ActivityFilter {
  /** null: every vault. NO_VAULT: actions with no vault open. */
  readonly vaultId: string | null;
  /** null: every agent. '': agents that gave no name. */
  readonly agent: string | null;
  readonly provider: ChatProvider | null;
  readonly outcome: ActivityOutcome | null;
  /** Only actions the user was asked about. */
  readonly asked: boolean;
  readonly kind: ActivityKind | null;
  readonly chatId: string | null;
  /** Lowercased words; every one must appear. Empty: no search. */
  readonly search: string;
  readonly offset: number;
  readonly limit: number;
}

/** A chat as it is now: its title, and whether a schedule started it. */
export interface ActivityChat {
  readonly title: string;
  readonly scheduled: boolean;
}

export interface ActivityViewer {
  readonly userId: string | null;
  readonly openVaultIds: ReadonlySet<string>;
  readonly chats?: ReadonlyMap<string, ActivityChat>;
}

/** A record as the view shows it. */
export type ActivityItem = ActionRecord & {
  readonly kinds: readonly ActivityKind[];
  readonly outcome: ActivityOutcome;
  readonly was_asked: boolean;
  /** The chat's title now; null when the chat is gone or the record names none. */
  readonly chat_title: string | null;
};

export interface ActivityPage {
  readonly items: readonly ActivityItem[];
  readonly total: number;
  /** Records of this account kept from view because their vault is locked. */
  readonly hiddenLocked: number;
  readonly vaults: ReadonlyArray<{ readonly id: string; readonly name: string }>;
  readonly agents: readonly string[];
  readonly providers: readonly ChatProvider[];
}

const agentKey = (r: ActionRecord) => r.agent.name ?? '';

function itemOf(r: ActionRecord, viewer: ActivityViewer): ActivityItem {
  const chat = r.chat_id === null ? undefined : viewer.chats?.get(r.chat_id);
  return { ...r, kinds: kindsOf(r, chat?.scheduled ?? false), outcome: outcomeOf(r), was_asked: wasAsked(r), chat_title: chat?.title ?? null };
}

function matches(item: ActivityItem, filter: ActivityFilter): boolean {
  if (filter.vaultId !== null && (item.vault?.id ?? NO_VAULT) !== filter.vaultId) return false;
  if (filter.agent !== null && agentKey(item) !== filter.agent) return false;
  if (filter.provider !== null && item.provider !== filter.provider) return false;
  if (filter.outcome !== null && item.outcome !== filter.outcome) return false;
  if (filter.asked && !item.was_asked) return false;
  if (filter.kind !== null && !item.kinds.includes(filter.kind)) return false;
  if (filter.chatId !== null && item.chat_id !== filter.chatId) return false;
  if (filter.search === '') return true;
  const text = searchText(item, item.chat_title);
  return filter.search.toLowerCase().split(/\s+/).every((word) => text.includes(word));
}

export function pageOfActivity(records: readonly ActionRecord[], filter: ActivityFilter, viewer: ActivityViewer): ActivityPage {
  const own = records.filter((r) => r.user_id === viewer.userId);
  const visible = own.filter((r) => r.vault === null || viewer.openVaultIds.has(r.vault.id));
  const newestFirst = [...visible].sort((a, b) => b.at - a.at);
  const shown = newestFirst.map((r) => itemOf(r, viewer)).filter((item) => matches(item, filter));
  const vaults = new Map<string, string>();
  for (const r of newestFirst) if (r.vault && !vaults.has(r.vault.id)) vaults.set(r.vault.id, r.vault.name);
  const providers = new Set(newestFirst.map((r) => r.provider));
  return {
    items: shown.slice(filter.offset, filter.offset + filter.limit),
    total: shown.length,
    hiddenLocked: own.length - visible.length,
    vaults: [...vaults].map(([id, name]) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name)),
    agents: [...new Set(newestFirst.map(agentKey))].sort((a, b) => a.localeCompare(b)),
    providers: PROVIDERS.filter((p) => providers.has(p)),
  };
}

const isWhole = (v: unknown): v is number => Number.isInteger(v);
const oneOf = <T>(list: readonly T[], v: unknown): T | null => ((list as readonly unknown[]).includes(v) ? (v as T) : null);

/** The filter the screen sent; anything unexpected reads as no filter, on the first page. */
export function parseActivityFilter(raw: unknown): ActivityFilter {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as Record<string, unknown>;
  return {
    vaultId: typeof r.vault_id === 'string' ? r.vault_id : null,
    agent: typeof r.agent === 'string' ? r.agent : null,
    provider: oneOf(PROVIDERS, r.provider),
    outcome: oneOf(ACTIVITY_OUTCOMES, r.outcome),
    asked: r.asked === true,
    kind: oneOf(ACTIVITY_KINDS, r.kind),
    chatId: typeof r.chat_id === 'string' ? r.chat_id : null,
    search: typeof r.search === 'string' ? r.search.trim().toLowerCase().slice(0, SEARCH_MAX) : '',
    offset: isWhole(r.offset) && r.offset > 0 ? r.offset : 0,
    limit: isWhole(r.limit) ? Math.min(Math.max(r.limit, 1), PAGE_MAX) : PAGE_DEFAULT,
  };
}
