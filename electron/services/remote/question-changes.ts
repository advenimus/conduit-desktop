/**
 * Told of every question asked or answered, so paired phones hear their chat list changed and get
 * their pushes. Quiet until the links run.
 */

import type { QuestionNotifier } from '../approval-queue.js';

let changed: (() => void) | null = null;
let pushes: { asked(requestId: string): void; answered(requestId: string): void } | null = null;

export const remoteQuestionNotices: QuestionNotifier = {
  asked: (question) => {
    changed?.();
    pushes?.asked(question.request_id);
  },
  answered: (requestId) => {
    changed?.();
    pushes?.answered(requestId);
  },
};

export function onQuestionsChanged(listener: (() => void) | null): void {
  changed = listener;
}

export function onQuestionPushes(listener: typeof pushes): void {
  pushes = listener;
}
