/**
 * The Agent activity screen in Settings reads the agent activity log here.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { parseActivityFilter } from '../services/action-log/action-log-query.js';
import { agentActivityStore, installAgentActivitySink, readAgentActivity } from '../services/action-log/agent-activity.js';

export function registerAgentActivityHandlers(): void {
  const state = AppState.getInstance();
  installAgentActivitySink(state);

  ipcMain.handle('agent_activity_list', (_e, raw: unknown) => readAgentActivity(state, parseActivityFilter(raw)));

  ipcMain.handle('agent_activity_start_over', async () => {
    await agentActivityStore().startOver();
    return agentActivityStore().status();
  });
}
