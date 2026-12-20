/**
 * The team admin's agent trust setting and "Agents can save team memories" switch in the app: one
 * reader for this run (team-trust.ts), the window's view of agent trust, and the admin's switches.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { readSettings } from './settings.js';
import { createTeamTrust, startTeamTrustWatch, type TeamTrust } from './team-trust.js';

export const TEAM_TRUST_CHANGED_EVENT = 'team-trust:changed';
export const TEAM_TRUST_NOT_ADMIN_MESSAGE = 'Only a team admin can change agent trust for the team.';
export const TEAM_TRUST_SET_FAILED_MESSAGE = "Couldn't change agent trust for the team. Check your connection and try again.";
export const TEAM_MEMORY_NOT_ADMIN_MESSAGE = 'Only a team admin can change whether agents save team memories.';
export const TEAM_MEMORY_SET_FAILED_MESSAGE = "Couldn't change whether agents save team memories. Check your connection and try again.";

interface TeamSwitchCall {
  readonly rpc: string;
  readonly notAdmin: string;
  readonly failed: string;
  readonly log: string;
}

const AGENT_TRUST: TeamSwitchCall = { rpc: 'set_team_agent_trust', notAdmin: TEAM_TRUST_NOT_ADMIN_MESSAGE, failed: TEAM_TRUST_SET_FAILED_MESSAGE, log: 'team agent trust' };
const AGENT_MEMORY: TeamSwitchCall = { rpc: 'set_team_agent_memory', notAdmin: TEAM_MEMORY_NOT_ADMIN_MESSAGE, failed: TEAM_MEMORY_SET_FAILED_MESSAGE, log: 'team agent memory' };

let instance: TeamTrust | null = null;

function accountOf(state: AppState): string | null {
  return state.authService.getAuthState().user?.id ?? null;
}

async function readRows(state: AppState): Promise<{ teams: unknown; vaults: unknown; roles: unknown }> {
  const db = state.authService.getDb();
  const teams = await db.from('teams').select('id, agent_trust_allowed, agent_memory_allowed');
  if (teams.error) throw new Error(teams.error.message);
  const vaults = await db.from('team_vaults').select('id, team_id');
  if (vaults.error) throw new Error(vaults.error.message);
  const account = accountOf(state);
  if (account === null) return { teams: teams.data, vaults: vaults.data, roles: null };
  const roles = await db.from('team_vault_members').select('team_vault_id, role').eq('user_id', account);
  if (roles.error) throw new Error(roles.error.message);
  return { teams: teams.data, vaults: vaults.data, roles: roles.data };
}

/** The app's one reader of the setting. */
export function teamTrust(): TeamTrust {
  if (instance === null) {
    const state = AppState.getInstance();
    instance = createTeamTrust({ account: () => accountOf(state), readRows: () => readRows(state) });
  }
  return instance;
}

function teamTrustNeeded(state: AppState): boolean {
  return readSettings().trusted_vaults.some((r) => r.kind === 'team') || state.teamVaultManager.openVaultIds().length > 0;
}

function record(args: unknown): Readonly<Record<string, unknown>> {
  return typeof args === 'object' && args !== null && !Array.isArray(args) ? (args as Record<string, unknown>) : {};
}

/** A team admin's switch: the server checks the caller is an admin and logs the change; then the setting is read again. */
async function setTeamSwitch(state: AppState, args: unknown, call: TeamSwitchCall): Promise<{ allowed: boolean }> {
  const { teamId, allowed } = record(args);
  if (typeof teamId !== 'string' || teamId === '' || typeof allowed !== 'boolean') throw new Error(call.failed);
  const { error } = await state.authService.getDb().rpc(call.rpc, { p_team_id: teamId, p_allowed: allowed });
  if (error) {
    console.warn(`[team-trust] changing the ${call.log} setting failed`, { code: error.code });
    throw new Error(error.code === '42501' ? call.notAdmin : call.failed);
  }
  console.info(`[team-trust] ${call.log} changed`, { allowed });
  await teamTrust().refresh();
  return { allowed };
}

/** Starts the checks; returns the stop function. */
export function startTeamTrust(state: AppState): () => void {
  return startTeamTrustWatch({
    refresh: () => teamTrust().refresh(),
    needed: () => teamTrustNeeded(state),
    onAccountChange: (cb) => {
      state.authService.onStateChange(() => cb());
      state.authService.onInitialized(() => cb());
    },
  });
}

export function registerTeamTrustHandlers(): void {
  const state = AppState.getInstance();
  teamTrust().onRefreshed(() => {
    const win = state.getMainWindow();
    if (win && !win.isDestroyed()) win.webContents.send(TEAM_TRUST_CHANGED_EVENT, teamTrust().allowedVaultIds());
  });
  ipcMain.handle('team_trust_allowed_vaults', async () => {
    await teamTrust().refresh();
    return teamTrust().allowedVaultIds();
  });
  ipcMain.handle('team_agent_trust_set', (_e, args) => setTeamSwitch(state, args, AGENT_TRUST));
  ipcMain.handle('team_agent_memory_set', (_e, args) => setTeamSwitch(state, args, AGENT_MEMORY));
}
