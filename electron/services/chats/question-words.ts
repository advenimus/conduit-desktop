// A question's title and its "why" line, as the chat's question card shows them. Pure, so the desktop's
// card and the host's answers to a paired phone read the same words.

import type { ApprovalMode } from '../ai/approval-mode-name.js';
import { whyItAsked } from './approval-mode-words.js';
import { toolQuestionTitle } from './tool-actions.js';

type DetailType = 'reveal' | 'type_secret' | 'tool_call';

export const QUESTION_TITLES: Readonly<Record<DetailType, string>> = {
  reveal: 'Show a secret to an agent?',
  type_secret: 'Type a secret outside its asset?',
  tool_call: "Allow an external agent's action?",
};

export type ScheduleAction = 'create' | 'change' | 'pause' | 'resume' | 'delete';

const SCHEDULE_VERBS: Readonly<Record<ScheduleAction, string>> = {
  create: 'Set up',
  change: 'Change',
  pause: 'Pause',
  resume: 'Resume',
  delete: 'Delete',
};

export function scheduleQuestionTitle(schedule: { action: ScheduleAction; current_name: string | null; name: string }): string {
  return `${SCHEDULE_VERBS[schedule.action]} the scheduled chat "${schedule.current_name ?? schedule.name}"?`;
}

/** The part of a question's detail its title reads. */
export interface TitledDetail {
  readonly type: DetailType;
  readonly tool?: string;
  readonly target?: string | null;
  readonly schedule?: { action: ScheduleAction; current_name: string | null; name: string };
}

/** The card's title: the action on its asset ("Run a command on web-01?"), a scheduled chat's change, or the kind of question. */
export function questionTitle(detail: TitledDetail): string {
  if (detail.type !== 'tool_call') return QUESTION_TITLES[detail.type];
  if (detail.schedule) return scheduleQuestionTitle(detail.schedule);
  // A detail held back (its words could not be checked for secrets) names no tool.
  if (!detail.tool) return QUESTION_TITLES.tool_call;
  return toolQuestionTitle(detail.tool, detail.target ?? null);
}

export const ALWAYS_ASKS_WHY = 'This action always asks.';
const ASKS_BEFORE = 'This chat asks before this action.';

/** The card's Why row: an always-ask action says so, a normal one names the mode that asked. */
export function questionWhy(kind: 'normal' | 'always_ask', mode: ApprovalMode | null | undefined): string {
  return kind === 'always_ask' ? ALWAYS_ASKS_WHY : (whyItAsked(mode) ?? ASKS_BEFORE);
}
