/**
 * IPC for scheduled chats: list the signed-in account's scheduled chats and whether they are saved,
 * create, change, pause, resume, run now and delete them, and start over when the saved ones cannot be read. The user sets them up here, in the app, with no question asked.
 * Runs show up as normal chats on CHAT_EVENT_CHANNEL; SCHEDULED_CHANGED_EVENT (scheduled-view.ts) tells
 * the window to list the scheduled chats again.
 */

import { ipcMain } from 'electron';
import type { ScheduledChatView, Scheduler } from '../services/scheduled/scheduler.js';
import { scheduledInput } from '../services/scheduled/scheduled-chat.js';
import { appScheduledDeps } from '../services/scheduled/app-scheduler.js';
import type { IpcRegistrar } from './sync-errors.js';

export interface ScheduledIpcDeps {
  scheduler: Pick<Scheduler, 'list' | 'saving' | 'startOver' | 'create' | 'update' | 'remove' | 'setPaused' | 'runNow'>;
  /** An open vault's name by id; null when it is not open. */
  openVaultName(vaultId: string): string | null;
  now(): number;
  /** Whether the user allowed Full auto in Settings. */
  fullAutoAllowed(): boolean;
}

function field(raw: unknown, name: string): unknown {
  return raw !== null && typeof raw === 'object' ? (raw as Record<string, unknown>)[name] : undefined;
}

/** Longer than any id Conduit gives a scheduled chat. */
const ID_LIMIT = 100;

function idOf(raw: unknown): string {
  const id = field(raw, 'id');
  if (typeof id !== 'string' || id === '' || id.length > ID_LIMIT) throw new Error('No scheduled chat was named.');
  return id;
}

function pausedOf(raw: unknown): boolean {
  const paused = field(raw, 'paused');
  if (typeof paused !== 'boolean') throw new Error('Say whether to pause the scheduled chat.');
  return paused;
}

export function registerScheduledHandlers(deps: ScheduledIpcDeps = appScheduledDeps(), ipc: IpcRegistrar = ipcMain): void {
  const setupOf = (raw: unknown, current?: ScheduledChatView) => {
    // A vault the scheduled chat already reaches keeps its place while it is not open.
    const kept = (vaultId: string) => (current?.reach.kind === 'chosen' ? current.reach.vaults.find((v) => v.id === vaultId)?.name ?? null : null);
    const mayFullAuto = deps.fullAutoAllowed() || current?.approvalMode === 'full_auto';
    return scheduledInput(raw, (vaultId) => deps.openVaultName(vaultId) ?? kept(vaultId), deps.now(), mayFullAuto);
  };

  ipc.handle('scheduled_list', async () => ({ scheduled: deps.scheduler.list(), saving: await deps.scheduler.saving() }));
  ipc.handle('scheduled_start_over', async () => {
    await deps.scheduler.startOver();
  });
  ipc.handle('scheduled_create', async (_e, raw) => ({ scheduled: await deps.scheduler.create(setupOf(raw)) }));
  ipc.handle('scheduled_update', async (_e, raw) => {
    const id = idOf(raw);
    const current = deps.scheduler.list().find((c) => c.id === id);
    return { scheduled: await deps.scheduler.update(id, setupOf(raw, current)) };
  });
  ipc.handle('scheduled_set_paused', async (_e, raw) => {
    const id = idOf(raw);
    return { scheduled: await deps.scheduler.setPaused(id, pausedOf(raw)) };
  });
  ipc.handle('scheduled_run_now', async (_e, raw) => ({ chatId: await deps.scheduler.runNow(idOf(raw)) }));
  ipc.handle('scheduled_delete', async (_e, raw) => {
    await deps.scheduler.remove(idOf(raw));
  });
}
