/**
 * The one queue of questions an agent's action raises for the user. A question waits until the
 * user answers it; nothing is ever approved or denied by time passing or by no window being open.
 */

import { randomUUID } from 'node:crypto';
import { currentCaller, currentChat, currentSession, type Caller, type ChatRef } from './request-caller.js';
import { approvalNoter } from './action-log/action-context.js';
import type { AnswerSource, AskedFacts } from './action-log/action-record.js';
import type { ApprovalMode } from './ai/approval-mode.js';
import type { RiskReason } from './ai/command-risk.js';
import type { VaultReach } from './chats/vault-reach.js';
import type { ChatEffort } from './chats/chat-effort.js';
import type { ScheduleTiming } from './scheduled/schedule-timing.js';
import type { ShownReason } from './secrets/shown-reason.js';

export type QuestionKind = 'normal' | 'always_ask';

export type Choice = 'once' | 'asset_in_chat' | 'deny';

const CHOICES: Readonly<Record<QuestionKind, readonly Choice[]>> = {
  normal: ['once', 'asset_in_chat', 'deny'],
  always_ask: ['once', 'deny'],
};

/** The vault the action touches; every question names it. */
export interface QuestionVault {
  readonly id: string;
  readonly name: string;
}

export interface RevealDetail {
  readonly type: 'reveal';
  readonly secret_kind: 'credential' | 'secret';
  readonly target_id: string;
  readonly target_name: string;
  /** The asset an embedded secret belongs to. */
  readonly owner_name: string | null;
  readonly purpose: string;
}

/** Which part of a stored secret would be typed; 'login' is a whole credential used to sign in. */
export type SecretPart = 'value' | 'username' | 'password' | 'totp' | 'login';

export interface SecretInQuestion {
  readonly secret_kind: 'credential' | 'secret';
  readonly target_id: string;
  readonly target_name: string;
  readonly owner_name: string | null;
  readonly part: SecretPart;
}

/** Typing a stored secret where the agent could read it: off its asset, or on its asset where it shows. */
export interface TypeSecretDetail {
  readonly type: 'type_secret';
  /** Set when every secret goes to its own asset: how the agent could read it back there. Absent: off its asset. */
  readonly reason?: ShownReason;
  readonly secrets: readonly SecretInQuestion[];
  readonly destination: {
    readonly kind: 'session' | 'new_connection';
    readonly name: string;
    readonly connection_type: string;
    readonly address: string | null;
  };
  /** The text the secret is typed in, whole, with its ref in place of the value; `summary_cut` as on a tool call. Absent for a new connection. */
  readonly summary?: string | null;
  readonly summary_cut?: boolean;
}

export type QuestionDetail = RevealDetail | TypeSecretDetail | ToolCallDetail;

/** An external agent's tool call that its approval mode asks about. */
export interface ToolCallDetail {
  readonly type: 'tool_call';
  readonly tool: string;
  readonly tool_class: 'look' | 'act' | 'always-ask';
  /** The session or entry the call acts on, by its name. */
  readonly target: string | null;
  /** What the call does in its own words, whole: the command, the text, the address. */
  readonly summary: string | null;
  /** True when the summary is longer than a short view shows whole (SUMMARY_MAX): such a view says the rest is in Conduit and offers no quick answer. Absent on older questions. */
  readonly summary_cut?: boolean;
  /** The scheduled chat a call creates, changes or deletes, as it would be after the call. */
  readonly schedule?: ScheduleInQuestion;
  /** Why the call always asks: a page holds a secret it may show or a script could still read, or its command is risky. */
  readonly reason?: PageReason | RiskReason;
}

/** Why a call on a web page always asks (question-words.ts says it in words). */
export type PageReason = 'page_has_secret' | 'page_given_secret';

export type ScheduleAction = 'create' | 'change' | 'pause' | 'resume' | 'delete';

export type ScheduleField = 'name' | 'instructions' | 'provider' | 'model' | 'effort' | 'approval_mode' | 'vaults' | 'timing' | 'paused';

/** A scheduled chat in a question: what it is called, does and reaches, in which mode, and when it runs. */
export interface ScheduleInQuestion {
  readonly action: ScheduleAction;
  /** The name of the scheduled chat the call changes or deletes; null for a new one. */
  readonly current_name: string | null;
  readonly name: string;
  readonly instructions: string;
  readonly provider: 'claude' | 'codex';
  readonly model: string | null;
  /** null: the provider's default. */
  readonly effort: ChatEffort | null;
  readonly approval_mode: ApprovalMode;
  readonly vaults: VaultReach;
  readonly timing: ScheduleTiming;
  readonly paused: boolean;
  /** For a change: the parts it changes. */
  readonly changes: readonly ScheduleField[];
}

export interface Question {
  readonly request_id: string;
  readonly kind: QuestionKind;
  readonly choices: readonly Choice[];
  readonly vault: QuestionVault;
  readonly agent_name: string | null;
  readonly detail: QuestionDetail;
  /** The Conduit chat whose agent asks; the question shows in that chat. Null for an external agent. */
  readonly chat: ChatRef | null;
  /** The approval mode that asked, when a chat's mode did. */
  readonly mode?: ApprovalMode;
  /** True when an external agent asks: it names itself, so its name is only its own claim. */
  readonly self_declared: boolean;
  /**
   * The id of the chat's tool call the question is about, as the chat's `tool_call` event names it:
   * the question opens on that call's row. Absent when no row matches (a secret a call reveals or
   * types, a Codex question no running call matched, an external agent).
   */
  readonly tool_call_id?: string;
}

export type QuestionInput = Omit<Question, 'request_id' | 'choices' | 'chat' | 'self_declared'> & {
  /** False when there is no chat to scope "This asset in this chat" to, as for an external agent. */
  readonly chat_scope?: boolean;
  /** The asking chat; by default the chat whose request is being served, if any. */
  readonly chat?: ChatRef | null;
  /** The open session the action goes into; by default the one the request being served acts in, if any. */
  readonly acting_session?: string | null;
};

function choicesFor(input: QuestionInput): readonly Choice[] {
  return input.chat_scope === false ? CHOICES.always_ask : CHOICES[input.kind];
}

export type Answer =
  | { readonly choice: 'once' }
  | { readonly choice: 'asset_in_chat' }
  | { readonly choice: 'deny'; readonly note: string | null };

export type { AnswerSource };

/** An answer Conduit gives itself: a vault locked, the asker stopped waiting, external agents turned off. */
export const CONDUIT_ANSWER: AnswerSource = { via: 'conduit', phone: null, verified: false };
export const WINDOW_ANSWER: AnswerSource = { via: 'window', phone: null, verified: false };
export const NOTICE_ANSWER: AnswerSource = { via: 'notice', phone: null, verified: false };

function askedFacts(input: QuestionInput): AskedFacts {
  return { kind: input.kind, about: input.detail.type, mode: input.mode ?? null };
}

export const DENY_NOTE_MAX = 500;

export const ASKER_GONE_NOTE = 'The agent stopped waiting for an answer.';

/** Reads an answer sent from a screen; null when it is not one. */
export function parseAnswer(raw: unknown): Answer | null {
  if (typeof raw !== 'object' || raw === null) return null;
  const { choice, note } = raw as { choice?: unknown; note?: unknown };
  if (choice === 'once' || choice === 'asset_in_chat') return { choice };
  if (choice !== 'deny') return null;
  const text = typeof note === 'string' ? note.trim().slice(0, DENY_NOTE_MAX) : '';
  return { choice, note: text || null };
}

export type AnswerResult = 'accepted' | 'not_waiting' | 'not_offered';

export interface QuestionNotifier {
  asked(question: Question): void;
  /** `question` and `by`: what was asked and where the answer came from. */
  answered(requestId: string, answer: Answer, by?: AnswerSource, question?: Question): void;
}

interface Waiting {
  readonly question: Question;
  readonly settle: (answer: Answer, by: AnswerSource) => void;
  readonly caller: Caller | null;
  readonly session: string | null;
}

export class ApprovalQueue {
  private readonly waiting = new Map<string, Waiting>();
  private notifier: QuestionNotifier | null = null;

  setNotifier(notifier: QuestionNotifier | null): void {
    this.notifier = notifier;
  }

  /** `stopped` fires when the asker no longer waits (its agent disconnected): the question is taken down. */
  ask(input: QuestionInput, stopped?: AbortSignal): Promise<Answer> {
    if (!input.vault.id || !input.vault.name.trim()) throw new Error('A question must name its vault');
    // The answer comes from a screen; it is noted in the asker's request for the action log.
    const noter = approvalNoter();
    const facts = askedFacts(input);
    const note = (choice: Answer['choice'], by: AnswerSource) => noter({ kind: 'answer', choice, asked: facts, by });
    if (stopped?.aborted) {
      note('deny', CONDUIT_ANSWER);
      return Promise.resolve({ choice: 'deny', note: ASKER_GONE_NOTE });
    }
    const { chat_scope: _scope, chat, acting_session: session = currentSession(), ...asked } = input;
    const caller = currentCaller();
    const question: Question = { ...asked, chat: chat ?? currentChat(), choices: choicesFor(input), self_declared: caller === 'outside', request_id: randomUUID() };
    stopped?.addEventListener('abort', () => this.answer(question.request_id, { choice: 'deny', note: ASKER_GONE_NOTE }), { once: true });
    return new Promise<Answer>((resolve) => {
      const settle = (answer: Answer, by: AnswerSource) => {
        note(answer.choice, by);
        resolve(answer);
      };
      this.waiting.set(question.request_id, { question, settle, caller, session });
      this.notifier?.asked(question);
    });
  }

  /** The first answer wins; any later answer to the same question is 'not_waiting'. */
  /** `by`: where the answer came from; Conduit's own answer unless a screen or a phone says otherwise. */
  answer(requestId: string, answer: Answer, by: AnswerSource = CONDUIT_ANSWER): AnswerResult {
    const entry = this.waiting.get(requestId);
    if (!entry) return 'not_waiting';
    if (!entry.question.choices.includes(answer.choice)) return 'not_offered';
    this.waiting.delete(requestId);
    entry.settle(answer, by);
    this.notifier?.answered(requestId, answer, by, entry.question);
    return 'accepted';
  }

  listPending(): Question[] {
    return [...this.waiting.values()].map((w) => w.question);
  }

  /** Denies everything still waiting. */
  denyAll(note: string | null): void {
    for (const id of [...this.waiting.keys()]) this.answer(id, { choice: 'deny', note });
  }

  /** Denies what is still waiting on these vaults (QuestionVault ids), for example when they lock. */
  denyFor(vaultIds: readonly string[], note: string | null): void {
    for (const [id, entry] of [...this.waiting]) {
      if (vaultIds.includes(entry.question.vault.id)) this.answer(id, { choice: 'deny', note });
    }
  }

  /** Denies what external agents are still waiting on, when "Allow external agents" is turned off. */
  denyFromOutside(note: string | null): void {
    for (const [id, entry] of [...this.waiting]) {
      if (entry.caller === 'outside') this.answer(id, { choice: 'deny', note });
    }
  }

  /** Denies what still waits to act in one open session, when the user takes it over. */
  denyForSession(sessionId: string, note: string | null): void {
    for (const [id, entry] of [...this.waiting]) {
      if (entry.session === sessionId) this.answer(id, { choice: 'deny', note });
    }
  }

  /** Denies what one chat is still waiting on, when it ends. */
  denyForChat(chatId: string, note: string | null): void {
    for (const [id, entry] of [...this.waiting]) {
      if (entry.question.chat?.id === chatId) this.answer(id, { choice: 'deny', note });
    }
  }
}
