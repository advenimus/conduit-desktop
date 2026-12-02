/**
 * The one queue of questions an agent's action raises for the user. A question waits until the
 * user answers it; nothing is ever approved or denied by time passing or by no window being open.
 */

import { randomUUID } from 'node:crypto';
import { currentCaller, type Caller } from './request-caller.js';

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

/** Typing a stored secret somewhere other than the asset it belongs to. */
export interface TypeSecretDetail {
  readonly type: 'type_secret';
  readonly secrets: readonly SecretInQuestion[];
  readonly destination: {
    readonly kind: 'session' | 'new_connection';
    readonly name: string;
    readonly connection_type: string;
    readonly address: string | null;
  };
}

export type QuestionDetail = RevealDetail | TypeSecretDetail;

export interface Question {
  readonly request_id: string;
  readonly kind: QuestionKind;
  readonly choices: readonly Choice[];
  readonly vault: QuestionVault;
  readonly agent_name: string | null;
  readonly detail: QuestionDetail;
}

export type QuestionInput = Omit<Question, 'request_id' | 'choices'>;

export type Answer =
  | { readonly choice: 'once' }
  | { readonly choice: 'asset_in_chat' }
  | { readonly choice: 'deny'; readonly note: string | null };

export const DENY_NOTE_MAX = 500;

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
  answered(requestId: string, answer: Answer): void;
}

interface Waiting {
  readonly question: Question;
  readonly settle: (answer: Answer) => void;
  readonly caller: Caller | null;
}

export class ApprovalQueue {
  private readonly waiting = new Map<string, Waiting>();
  private notifier: QuestionNotifier | null = null;

  setNotifier(notifier: QuestionNotifier | null): void {
    this.notifier = notifier;
  }

  ask(input: QuestionInput): Promise<Answer> {
    if (!input.vault.id || !input.vault.name.trim()) throw new Error('A question must name its vault');
    const question: Question = { ...input, choices: CHOICES[input.kind], request_id: randomUUID() };
    return new Promise<Answer>((settle) => {
      this.waiting.set(question.request_id, { question, settle, caller: currentCaller() });
      this.notifier?.asked(question);
    });
  }

  /** The first answer wins; any later answer to the same question is 'not_waiting'. */
  answer(requestId: string, answer: Answer): AnswerResult {
    const entry = this.waiting.get(requestId);
    if (!entry) return 'not_waiting';
    if (!entry.question.choices.includes(answer.choice)) return 'not_offered';
    this.waiting.delete(requestId);
    entry.settle(answer);
    this.notifier?.answered(requestId, answer);
    return 'accepted';
  }

  listPending(): Question[] {
    return [...this.waiting.values()].map((w) => w.question);
  }

  /** Denies everything still waiting, for example when the vault locks. */
  denyAll(note: string | null): void {
    for (const id of [...this.waiting.keys()]) this.answer(id, { choice: 'deny', note });
  }

  /** Denies what external agents are still waiting on, when "Allow external agents" is turned off. */
  denyFromOutside(note: string | null): void {
    for (const [id, entry] of [...this.waiting]) {
      if (entry.caller === 'outside') this.answer(id, { choice: 'deny', note });
    }
  }
}
