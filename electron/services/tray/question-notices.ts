// Desktop notifications for the questions agents raise while the window is closed or behind other
// apps. A normal question can be answered right there with Allow once or Deny; an always-ask question,
// or one whose action is too long to show whole, only opens its chat. A notification goes away once its question is answered anywhere.

import type { Answer, Question, QuestionNotifier } from '../approval-queue.js';
import { isNewServer } from '../chats/question-words.js';
import type { TrayOpen } from './tray-status.js';
import { askerOf, quickAnswers, summaryShortened, wantOf } from './question-text.js';

export interface NoticeSpec {
  readonly title: string;
  readonly body: string;
  /** Button labels, in order; an action reports its index. */
  readonly actions: readonly string[];
}

export interface NoticeHandlers {
  action(index: number): void;
  click(): void;
}

export interface QuestionNoticeDeps {
  show(spec: NoticeSpec, on: NoticeHandlers): { close(): void };
  /** The window is shown and focused, so the question is already in front of the user. */
  windowInFront(): boolean;
  answer(requestId: string, answer: Answer): void;
  open(target: TrayOpen): void;
}

const ALWAYS_ASKS = 'This always asks, so answer it in Conduit.';
const NEW_SERVER = 'This server is new, so check it and answer in Conduit.';
const READ_IN_FULL = 'The rest of it is in Conduit, so read it and answer there.';

function targetOf(question: Question): TrayOpen {
  return question.chat ? { kind: 'chat', chatId: question.chat.id } : { kind: 'needs_you' };
}

function noticeFor(question: Question, deps: QuestionNoticeDeps): { spec: NoticeSpec; on: NoticeHandlers } {
  const target = targetOf(question);
  const open = () => deps.open(target);
  const what = `${wantOf(question)}, in ${question.vault.name}.`;
  const title = `${askerOf(question)} needs your OK`;
  if (!quickAnswers(question)) {
    const why = isNewServer(question.detail) ? NEW_SERVER : summaryShortened(question) ? READ_IN_FULL : ALWAYS_ASKS;
    return { spec: { title, body: `${what} ${why}`, actions: ['Open to answer'] }, on: { action: open, click: open } };
  }
  const id = question.request_id;
  const byIndex = [
    () => deps.answer(id, { choice: 'once' }),
    () => deps.answer(id, { choice: 'deny', note: null }),
    open,
  ];
  return {
    spec: { title, body: what, actions: ['Allow once', 'Deny', question.chat ? 'Open chat' : 'Open Conduit'] },
    on: { action: (index) => byIndex[index]?.(), click: open },
  };
}

export function questionNotices(deps: QuestionNoticeDeps): QuestionNotifier {
  const shown = new Map<string, { close(): void }>();
  return {
    asked(question) {
      if (deps.windowInFront()) return;
      const { spec, on } = noticeFor(question, deps);
      shown.set(question.request_id, deps.show(spec, on));
    },
    answered(requestId) {
      shown.get(requestId)?.close();
      shown.delete(requestId);
    },
  };
}
