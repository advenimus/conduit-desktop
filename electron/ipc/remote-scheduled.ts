/**
 * The signed-in account's scheduled chats as a paired phone reaches them: listed with their text
 * scrubbed of secrets, paused or resumed, and run now, through the scheduler the desktop's own
 * screens use. Run now there checks the plan and the vaults the scheduled chat reaches, as at the
 * desktop. Nothing here creates, changes or deletes a scheduled chat.
 */

import type { Scrub } from '../services/action-log/action-redaction.js';
import { RemoteChatNotFound } from '../services/remote/remote-chats.js';
import type { RemoteScheduled, RemoteScheduledChat } from '../services/remote/remote-scheduled.js';
import type { Scheduler, ScheduledChatView } from '../services/scheduled/scheduler.js';
import { remoteText } from './remote-chats.js';

export interface RemoteScheduledDeps {
  scheduler: Pick<Scheduler, 'list' | 'setPaused' | 'runNow'>;
  /** Scrubs the secret values of every usable open vault; null when none is open. */
  scrub(): Scrub | null;
}

export function createRemoteScheduled(deps: RemoteScheduledDeps): RemoteScheduled {
  const shown = (chat: ScheduledChatView, clean: (text: string) => string): RemoteScheduledChat => ({
    id: chat.id,
    name: clean(chat.name),
    instructions: clean(chat.instructions),
    provider: chat.provider,
    model: chat.model,
    effort: chat.effort,
    approvalMode: chat.approvalMode,
    reach: chat.reach,
    timing: chat.timing,
    paused: chat.paused,
    createdAt: chat.createdAt,
    nextRunAt: chat.nextRunAt,
    waiting: chat.waiting,
    lastRunChatId: chat.lastRunChatId,
  });

  /** The account's own scheduled chat; the scheduler sees only the signed-in account's. */
  const mine = (scheduleId: string) => {
    if (!deps.scheduler.list().some((c) => c.id === scheduleId)) throw new RemoteChatNotFound('This scheduled chat was not found.');
  };

  return {
    async list() {
      const clean = remoteText(deps.scrub());
      return deps.scheduler.list().map((c) => shown(c, clean));
    },
    async setPaused(scheduleId, paused) {
      mine(scheduleId);
      return shown(await deps.scheduler.setPaused(scheduleId, paused), remoteText(deps.scrub()));
    },
    async runNow(scheduleId) {
      mine(scheduleId);
      return deps.scheduler.runNow(scheduleId);
    },
  };
}
