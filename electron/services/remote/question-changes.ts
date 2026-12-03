/** Told of every question asked or answered, so paired phones hear their chat list changed. Quiet until the links run. */

import type { QuestionNotifier } from '../approval-queue.js';

let changed: (() => void) | null = null;

export const remoteQuestionNotices: QuestionNotifier = {
  asked: () => changed?.(),
  answered: () => changed?.(),
};

export function onQuestionsChanged(listener: (() => void) | null): void {
  changed = listener;
}
