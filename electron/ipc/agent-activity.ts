/**
 * The Agent activity view reads the agent activity log here, exports it, and is told when a new
 * record arrives so it updates while open.
 */

import fs from 'node:fs';
import { dialog, ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { parseActivityFilter, type ActivityChat } from '../services/action-log/action-log-query.js';
import {
  agentActivityStore,
  allAgentActivity,
  installAgentActivitySink,
  onAgentActivity,
  readAgentActivity,
  type ActivityChats,
} from '../services/action-log/agent-activity.js';
import { activityCsv, activityJson, type ExportFormat } from '../services/action-log/activity-export.js';
import { appSavedChats } from '../services/chats/app-saved-chats.js';
import { chatName } from '../services/chats/chat-name.js';

export const AGENT_ACTIVITY_CHANGED_EVENT = 'agent_activity_changed';
/** New records come in bursts (one per request); the view reloads at most this often. */
const CHANGED_EVERY_MS = 400;

const savedChatTitles: ActivityChats = async (userId) => {
  const { chats } = await appSavedChats().list(userId);
  return new Map<string, ActivityChat>(
    chats.map((c) => [c.header.chatId, { title: c.title ?? chatName(c.header.provider, null), scheduled: c.scheduleId !== null }]),
  );
};

function exportRequest(raw: unknown): { format: ExportFormat; filter: unknown } {
  const r = (typeof raw === 'object' && raw !== null ? raw : {}) as { format?: unknown; filter?: unknown };
  return { format: r.format === 'json' ? 'json' : 'csv', filter: r.filter };
}

export function registerAgentActivityHandlers(): void {
  const state = AppState.getInstance();
  installAgentActivitySink(state);

  let queued: ReturnType<typeof setTimeout> | null = null;
  onAgentActivity(() => {
    if (queued) return;
    queued = setTimeout(() => {
      queued = null;
      const win = state.getMainWindow();
      if (win && !win.isDestroyed()) win.webContents.send(AGENT_ACTIVITY_CHANGED_EVENT);
    }, CHANGED_EVERY_MS);
  });

  ipcMain.handle('agent_activity_list', (_e, raw: unknown) => readAgentActivity(state, parseActivityFilter(raw), savedChatTitles));

  ipcMain.handle('agent_activity_start_over', async () => {
    await agentActivityStore().startOver();
    return agentActivityStore().status();
  });

  /** Asks where to save, then writes every record the filter matches. Returns how many, or null when the user cancelled. */
  ipcMain.handle('agent_activity_export', async (_e, raw: unknown) => {
    const { format, filter } = exportRequest(raw);
    const win = state.getMainWindow();
    const options = {
      title: 'Export agent activity',
      defaultPath: `conduit-agent-activity-${new Date().toISOString().slice(0, 10)}.${format}`,
      filters: [format === 'csv' ? { name: 'CSV', extensions: ['csv'] } : { name: 'JSON', extensions: ['json'] }],
    };
    const picked = win ? await dialog.showSaveDialog(win, options) : await dialog.showSaveDialog(options);
    if (picked.canceled || !picked.filePath) return null;
    const items = await allAgentActivity(state, parseActivityFilter(filter), savedChatTitles);
    fs.writeFileSync(picked.filePath, format === 'csv' ? activityCsv(items) : activityJson(items, Date.now()), { mode: 0o600 });
    return items.length;
  });
}
