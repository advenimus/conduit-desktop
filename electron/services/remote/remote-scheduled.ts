/**
 * The host's scheduled chats as a paired phone sees them: listed, paused or resumed, and run now,
 * through the scheduler the desktop uses, for the signed-in account only. Creating, changing or
 * deleting one is done at the host and is never a request of the link (remote-request.ts).
 */

import type { RunWaiting } from '../scheduled/scheduled-view.js';
import type { ScheduleTiming } from '../scheduled/schedule-timing.js';
import type { ChatProvider, VaultReach } from '../chats/chat-events.js';
import type { ChatEffort } from '../chats/chat-effort.js';

export interface RemoteScheduledChat {
  readonly id: string;
  readonly name: string;
  /** The run's first message, scrubbed of secrets. */
  readonly instructions: string;
  readonly provider: ChatProvider;
  readonly model: string | null;
  /** null: the provider's default. */
  readonly effort: ChatEffort | null;
  readonly approvalMode: string;
  readonly reach: VaultReach;
  readonly timing: ScheduleTiming;
  readonly paused: boolean;
  readonly createdAt: number;
  readonly nextRunAt: number | null;
  readonly waiting: RunWaiting | null;
  /** The chat of the last run; its runs are the chats listed with this scheduled chat's id. */
  readonly lastRunChatId: string | null;
}

export interface RemoteScheduled {
  list(): Promise<readonly RemoteScheduledChat[]>;
  setPaused(scheduleId: string, paused: boolean): Promise<RemoteScheduledChat>;
  /** Starts a run now, with the plan and vault checks of Run now at the desktop; resolves to the run's chat. */
  runNow(scheduleId: string): Promise<string>;
}
