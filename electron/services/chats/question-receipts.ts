// A question in a chat that had no tool call row to fold into (a secret a call reveals or types, a
// Codex question no running call matched) leaves a one-line receipt in the chat once it is answered.

import type { Answer, AnswerSource, Question } from '../approval-queue.js';
import type { ChatEvent } from './chat-events.js';
import { questionTitle } from './question-words.js';

/** The receipt event for the question's chat, or null when the question folds into its row or is not a chat's. */
export function questionReceipt(question: Question, answer: Answer, by: AnswerSource): { chatId: string; event: ChatEvent } | null {
  if (!question.chat || question.tool_call_id) return null;
  return {
    chatId: question.chat.id,
    event: {
      type: 'question_receipt',
      id: question.request_id,
      title: questionTitle(question.detail),
      choice: answer.choice,
      note: answer.choice === 'deny' ? answer.note : null,
      by: { via: by.via, phone: by.phone, verified: by.verified, ...(by.linkId ? { linkId: by.linkId } : {}) },
    },
  };
}
