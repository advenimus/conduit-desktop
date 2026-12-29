// A question's title and its "why" line, as the chat's question card shows them. Pure, so the desktop's
// card and the host's answers to a paired phone read the same words.

import type { ApprovalMode } from '../ai/approval-mode-name.js';
import type { RiskReason } from '../ai/command-risk.js';
import type { ShownReason } from '../secrets/shown-reason.js';
import { visibleText } from '../visible-text.js';
import { whyItAsked } from './approval-mode-words.js';
import { toolQuestionTitle } from './tool-actions.js';

type DetailType = 'reveal' | 'type_secret' | 'tool_call';

export const QUESTION_TITLES: Readonly<Record<DetailType, string>> = {
  reveal: 'Show a secret to an agent?',
  type_secret: 'Type a secret outside its asset?',
  tool_call: "Allow an external agent's action?",
};

/** A secret typed into its own asset where the agent could read it back. */
const SHOWN_TITLE = 'Type a secret where the agent can read it?';

/** Why a secret question always asks, when the secret goes to its own asset or a page holds one. */
export type SecretReason = ShownReason | 'page_has_secret' | 'page_given_secret';

export const SECRET_REASON_WHY: Readonly<Record<SecretReason, string>> = {
  command: "A command's output can show a secret in its command line, so this always asks.",
  terminal: "Conduit can't tell if this terminal hides what is typed, so this always asks.",
  screen: 'A screenshot can show text typed on a remote screen, so this always asks.',
  field: 'Only a password field that Conduit fills itself keeps a secret hidden on a page, so this always asks.',
  page_script: 'The agent ran a script on this page or its site, which could pass on what is typed, so this always asks.',
  page_has_secret: 'A secret was typed into this page or the one before it, and this could show it to the agent, so this always asks.',
  page_given_secret: 'This page was given a secret, and a script could still read it, so this always asks.',
};

/** Why a command always asks. */
const RISK_REASON_WHY: Readonly<Record<RiskReason, string>> = {
  wipes_disk: 'This can wipe a disk, so it always asks.',
  deletes_data: 'This deletes data in a database, so it always asks.',
  destroys_infrastructure: 'This destroys infrastructure or Git history, so it always asks.',
  runs_hidden_code: 'This runs code it downloads or hides, so it always asks.',
  deletes_files: 'This deletes files, so it always asks.',
  cuts_access: 'This can cut off access to the machine, so it always asks.',
  changes_users: 'This changes users or opens permissions, so it always asks.',
  stops_service: 'This stops a service or removes containers, so it always asks.',
  restarts: 'This restarts or shuts down the machine, so it always asks.',
  unreadable: 'Conduit cannot tell what this command runs, so it always asks.',
  not_checked: 'Conduit could not check this command, so it asks.',
};

/** The reason of a question about a server this computer has not trusted yet. */
export const NEW_SERVER = 'new_server';

/** Why a tool call always asks: a page holds a secret it may show or a script could still read, its command is risky, or it connects to a server not trusted yet. */
export type ToolCallReason = 'page_has_secret' | 'page_given_secret' | RiskReason | typeof NEW_SERVER;

type Reason = SecretReason | ToolCallReason;

export const isNewServer = (detail: { readonly type: string; readonly reason?: string }): boolean => detail.type === 'tool_call' && detail.reason === NEW_SERVER;

const REASON_WHY: Readonly<Record<Reason, string>> = {
  ...SECRET_REASON_WHY,
  ...RISK_REASON_WHY,
  [NEW_SERVER]: 'Conduit asks once for each new server and remembers your yes.',
};

const REASONS: ReadonlySet<string> = new Set(Object.keys(REASON_WHY));

/** Why a question with this reason always asks; null for a reason that has no words here. */
export function reasonWhy(reason: unknown): string | null {
  return typeof reason === 'string' && REASONS.has(reason) ? REASON_WHY[reason as Reason] : null;
}

export type ScheduleAction = 'create' | 'change' | 'pause' | 'resume' | 'delete';

const SCHEDULE_VERBS: Readonly<Record<ScheduleAction, string>> = {
  create: 'Set up',
  change: 'Change',
  pause: 'Pause',
  resume: 'Resume',
  delete: 'Delete',
};

export function scheduleQuestionTitle(schedule: { action: ScheduleAction; current_name: string | null; name: string }): string {
  return `${SCHEDULE_VERBS[schedule.action]} the scheduled chat "${visibleText(schedule.current_name ?? schedule.name)}"?`;
}

/** The part of a question's detail its title reads. */
export interface TitledDetail {
  readonly type: DetailType;
  readonly tool?: string;
  readonly target?: string | null;
  readonly schedule?: { action: ScheduleAction; current_name: string | null; name: string };
  readonly reason?: string;
}

/** The card's title: the action on its asset ("Run a command on web-01?"), a scheduled chat's change, or the kind of question. */
export function questionTitle(detail: TitledDetail): string {
  if (detail.type === 'type_secret' && reasonWhy(detail.reason) !== null) return SHOWN_TITLE;
  if (detail.type !== 'tool_call') return QUESTION_TITLES[detail.type];
  if (detail.schedule) return scheduleQuestionTitle(detail.schedule);
  // A detail held back (its words could not be checked for secrets) names no tool.
  if (!detail.tool) return QUESTION_TITLES.tool_call;
  return toolQuestionTitle(detail.tool, detail.target ? visibleText(detail.target) : null);
}

export const ALWAYS_ASKS_WHY = 'This action always asks.';
const ASKS_BEFORE = 'This chat asks before this action.';

/** The card's Why row: a secret question says how the agent could see the secret, a risky command what it does, an always-ask action says it always asks, a normal one names the mode that asked. */
export function questionWhy(kind: 'normal' | 'always_ask', mode: ApprovalMode | null | undefined, detail?: { readonly reason?: unknown }): string {
  const why = kind === 'always_ask' ? reasonWhy(detail?.reason) : null;
  if (why !== null) return why;
  return kind === 'always_ask' ? ALWAYS_ASKS_WHY : (whyItAsked(mode) ?? ASKS_BEFORE);
}
