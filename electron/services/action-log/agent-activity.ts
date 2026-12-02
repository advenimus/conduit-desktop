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
    safeStorage,
    // The same check the saved unlock uses: no OS keyring (or a weak one) means nothing is saved.
    storeUsable: () => getAutoUnlockStore().status().usable,
    dir: () => path.join(getDataDir(), ACTIVITY_DIR),
    now: () => Date.now(),
  });
  return store;
}

type ViewerState = Pick<AppState, 'authService' | 'vault' | 'currentVaultPath' | 'teamVaultManager'>;

/** The signed-in account, and the vaults open now: today's personal vault (by path) and team vault. */
export function activityViewer(state: ViewerState): ActivityViewer {
  const open = new Set<string>();
  if (state.vault.isUnlocked()) open.add(state.currentVaultPath);
  const teamId = state.teamVaultManager.getActiveVaultId();
  if (teamId && state.teamVaultManager.getActiveVault()?.isUnlocked()) open.add(teamId);
  return { userId: state.authService?.getAuthState().user?.id ?? null, openVaultIds: open };
}

export interface AgentActivity {
  readonly status: ActionLogStatus;
  readonly skipped: number;
  readonly page: ActivityPage;
}

export function readAgentActivity(state: ViewerState, filter: ActivityFilter): AgentActivity {
  const s = agentActivityStore();
  const { records, skipped } = s.read();
  return { status: s.status(), skipped, page: pageOfActivity(records, filter, activityViewer(state)) };
}

function toTeamLog(state: AppState, record: ActionRecord): void {
  const event = teamAuditEventOf(record);
  // logAudit names the active team; a record from a team vault closed since is left out.
  if (event && state.teamVaultManager.getActiveVaultId() === event.teamVaultId) logAudit(state, event);
}

export function installAgentActivitySink(state: AppState): void {
  setActionSink((record) => {
    agentActivityStore().append(record);
    toTeamLog(state, record);
  });
}
