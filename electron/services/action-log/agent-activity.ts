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
import { pageOfActivity, type ActivityFilter, type ActivityPage, type ActivityViewer } from './action-log-query.js';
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

type ViewerState = Pick<AppState, 'authService' | 'vault' | 'currentVaultPath' | 'teamVaultManager' | 'appSync'>;

/** The signed-in account, and every vault open now: personal vaults by path, team vaults by id. */
export function activityViewer(state: ViewerState): ActivityViewer {
  const open = new Set<string>();
  if (state.vault.isUnlocked()) open.add(state.currentVaultPath);
  for (const held of state.appSync.heldVaults()) if (held.vault.isUnlocked()) open.add(held.path);
  for (const id of state.teamVaultManager.openVaultIds()) if (state.teamVaultManager.vaultOf(id)?.isUnlocked()) open.add(id);
  return { userId: state.authService?.getAuthState().user?.id ?? null, openVaultIds: open };
}

export interface AgentActivity {
  readonly status: ActionLogStatus;
  readonly skipped: number;
  readonly page: ActivityPage;
}

export async function readAgentActivity(state: ViewerState, filter: ActivityFilter): Promise<AgentActivity> {
  const s = agentActivityStore();
  const { records, skipped } = await s.read();
  return { status: await s.status(), skipped, page: pageOfActivity(records, filter, activityViewer(state)) };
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
    void agentActivityStore().append(record);
    toTeamLog(state, record);
  });
}
