/**
 * The app's agent activity log: the store on this computer, what the signed-in user may see of
 * it, and the sink the socket server writes every record to (team vault changes also go to the
 * team audit log).
 */

import path from 'node:path';
import { safeStorage } from 'electron';
import { getDataDir } from '../env-config.js';
import { getAutoUnlockStore } from '../vault/auto-unlock-electron.js';
import { logAudit } from '../audit.js';
import type { AppState } from '../state.js';
import { createActionLogStore, type ActionLogStatus, type ActionLogStore } from './action-log-store.js';
import { pageOfActivity, type ActivityChat, type ActivityFilter, type ActivityItem, type ActivityPage, type ActivityViewer } from './action-log-query.js';
import { setActionSink } from './action-sink.js';
import type { ActionRecord } from './action-record.js';
import { teamAuditEventOf } from './team-audit.js';

export const ACTIVITY_DIR = 'agent-activity';

let store: ActionLogStore | null = null;

export function agentActivityStore(): ActionLogStore {
  store ??= createActionLogStore({
    secureStore: safeStorage,
    // The same check the saved unlock uses: no OS keyring (or a weak one) means nothing is saved.
    storeUsable: async () => (await getAutoUnlockStore().status()).usable,
    dir: () => path.join(getDataDir(), ACTIVITY_DIR),
    now: () => Date.now(),
  });
  return store;
}

type ViewerState = Pick<AppState, 'authService' | 'teamVaultManager' | 'appSync'>;

/** The signed-in account, and every vault open now: personal vaults by path, team vaults by id. */
export function activityViewer(state: ViewerState): ActivityViewer {
  const open = new Set<string>();
  for (const held of state.appSync.heldVaults()) if (held.vault.isUnlocked()) open.add(held.path);
  for (const id of state.teamVaultManager.openVaultIds()) if (state.teamVaultManager.vaultOf(id)?.isUnlocked()) open.add(id);
  return { userId: state.authService?.getAuthState().user?.id ?? null, openVaultIds: open };
}

export interface AgentActivity {
  readonly status: ActionLogStatus;
  readonly skipped: number;
  /** Places where a record does not follow the one before it (action-log-store.ts). */
  readonly breaks: number;
  readonly page: ActivityPage;
}

/** The chats the viewer may see, by id: their title now and whether a schedule started them. */
export type ActivityChats = (userId: string | null) => Promise<ReadonlyMap<string, ActivityChat>>;

const noChats: ActivityChats = async () => new Map();

/** The log once, with what the viewer may see of it. */
async function readOnce(state: ViewerState, chats: ActivityChats) {
  const s = agentActivityStore();
  const { records, skipped, breaks } = await s.read();
  const viewer = activityViewer(state);
  const known = await chats(viewer.userId).catch((err: unknown) => {
    console.warn('[action-log] could not read the chat list for agent activity', { name: err instanceof Error ? err.name : 'Error' });
    return new Map<string, ActivityChat>();
  });
  return { status: await s.status(), skipped, breaks, records, viewer: { ...viewer, chats: known } };
}

export async function readAgentActivity(state: ViewerState, filter: ActivityFilter, chats: ActivityChats = noChats): Promise<AgentActivity> {
  const { records, viewer, ...rest } = await readOnce(state, chats);
  return { ...rest, page: pageOfActivity(records, filter, viewer) };
}

/** Every record the filter matches, newest first, for an export: the log as it was when the export began. */
export async function allAgentActivity(state: ViewerState, filter: ActivityFilter, chats: ActivityChats = noChats): Promise<readonly ActivityItem[]> {
  const { records, viewer } = await readOnce(state, chats);
  return pageOfActivity(records, { ...filter, offset: 0, limit: records.length }, viewer).items;
}

type Listener = () => void;
const listeners = new Set<Listener>();

/** Told after each new record; returns the way to stop. */
export function onAgentActivity(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

function toTeamLog(state: AppState, record: ActionRecord): void {
  const event = teamAuditEventOf(record);
  // Sent to the team of that vault while it is open, in front or not; a record from a team vault closed since is left out.
  const teamId = event?.teamVaultId ? state.teamVaultManager.teamIdOf(event.teamVaultId) : null;
  if (event && teamId) logAudit(state, { ...event, teamId });
}

export function installAgentActivitySink(state: AppState): void {
  setActionSink((record) => {
    // Never rejects; the store writes records in the order they arrive.
    void agentActivityStore().append(record).then(() => {
      for (const listener of listeners) listener();
    });
    toTeamLog(state, record);
  });
}
