// How the Agent activity view and its export word what allowed an action, why the user was asked and
// who answered, with the record fields they word. Pure, so the view and the export read the same words.

import { MODE_LABELS } from '../chats/approval-mode-words.js';
import type { ApprovalMode } from '../ai/approval-mode-name.js';
import type { QuestionAnswerSource } from '../chats/chat-events.js';

export type RecordedApproval =
  | 'none_needed'
  | 'not_asked'
  | 'once'
  | 'asset_in_chat'
  | 'denied'
  | 'mode_ask'
  | 'mode_ask_for_changes'
  | 'mode_full_auto';

/** Why the user was asked: the kind of question, what it was about, and the chat's mode that asked (null outside a chat's mode). */
export interface AskedFacts {
  readonly kind: 'normal' | 'always_ask';
  readonly about: 'tool_call' | 'reveal' | 'type_secret';
  readonly mode: ApprovalMode | null;
}

/**
 * Where an answer came from: Conduit's window, a notification, a paired phone (verified: the phone's
 * key signed it, which takes Face ID, Touch ID or the passcode), or Conduit itself (a vault locked,
 * the agent stopped waiting). The same as a chat's question events name it.
 */
export type AnswerSource = Readonly<QuestionAnswerSource>;

const APPROVALS: Readonly<Record<RecordedApproval, string>> = {
  none_needed: 'No approval needed',
  not_asked: 'Stopped before anyone was asked',
  once: 'Allowed once',
  asset_in_chat: 'Allowed for this asset in this chat',
  denied: 'Denied',
  mode_ask: 'Allowed by the Ask mode',
  mode_ask_for_changes: 'Allowed by the Ask for changes mode',
  mode_full_auto: 'Allowed by the Full auto mode',
};

export function approvalLabel(approval: RecordedApproval): string {
  return APPROVALS[approval];
}

/** Why the user was asked, in one sentence. */
export function askedReason(asked: AskedFacts | null): string | null {
  if (!asked) return null;
  if (asked.about === 'reveal') return 'Showing a secret always asks you.';
  if (asked.about === 'type_secret') return 'Typing a secret where an agent could read it always asks you.';
  if (asked.kind === 'always_ask') return 'This action always asks you.';
  return asked.mode ? `The chat's ${MODE_LABELS[asked.mode]} mode asks before this kind of action.` : "Conduit's approval mode asks before this kind of action.";
}

/** Who answered and how. */
export function answeredByLabel(by: AnswerSource | null): string | null {
  if (!by) return null;
  if (by.via === 'window') return 'You, in Conduit';
  if (by.via === 'notice') return 'You, from a notification';
  if (by.via === 'conduit') return 'Conduit, because the agent stopped waiting or the vault locked';
  const phone = by.phone ?? 'a paired phone';
  return by.verified ? `You, on ${phone}, with Face ID, Touch ID or the passcode` : `You, on ${phone}`;
}
