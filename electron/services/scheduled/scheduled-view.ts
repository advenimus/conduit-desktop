// What a scheduled chat is, as the main process keeps it and the window shows it. Types and constants
// only, with no Node or DOM imports, so the main process and the renderer share them.

import type { ChatProvider } from '../chats/chat-events.js';
import type { ChatEffort } from '../chats/chat-effort.js';
import type { ReachVault, VaultReach } from '../chats/vault-reach.js';
import type { ApprovalMode } from '../ai/approval-mode-name.js';
import type { ScheduleTiming } from './schedule-timing.js';

/** Sent to the window when the scheduled chats change or a run starts, so it lists them again. */
export const SCHEDULED_CHANGED_EVENT = 'scheduled:changed';

export interface ScheduledChatSetup {
  readonly name: string;
  /** The run's first message, as the user wrote it. */
  readonly instructions: string;
  readonly provider: ChatProvider;
  /** null leaves the choice to the provider. */
  readonly model: string | null;
  /** null leaves the choice to the provider. */
  readonly effort: ChatEffort | null;
  readonly approvalMode: ApprovalMode;
  readonly reach: VaultReach;
  /** "Don't use memory": each run loads and saves no memories. */
  readonly memoryOff: boolean;
  readonly timing: ScheduleTiming;
}

export interface ScheduledChat extends ScheduledChatSetup {
  readonly id: string;
  /** The account that made it; null in local mode. */
  readonly ownerId: string | null;
  /** Paused by the user: no runs until resumed. */
  readonly paused: boolean;
  readonly createdAt: number;
  /** Runs only for run times after this: the last run's time, or when the timing was set or the schedule resumed. */
  readonly since: number;
  /** The chat of the last run, while it may still be working. */
  readonly lastRunChatId: string | null;
}

/** What a due run waits for before it can start. */
export type RunWaiting =
  | { readonly on: 'vaults'; readonly vaults: readonly ReachVault[] }
  | { readonly on: 'any_vault' }
  | { readonly on: 'previous_run'; readonly chatId: string }
  /** The account's plan does not run scheduled chats (Pro and Team do); it runs again on renewal. */
  | { readonly on: 'plan' };

/** A due run that waits for a vault to be unlocked. */
export type UnlockWaiting = Extract<RunWaiting, { on: 'vaults' | 'any_vault' }>;

export interface ScheduledChatView extends ScheduledChat {
  /** The next run time; null while paused. */
  readonly nextRunAt: number | null;
  /** A run time passed and its run waits; null when nothing waits. */
  readonly waiting: RunWaiting | null;
}
