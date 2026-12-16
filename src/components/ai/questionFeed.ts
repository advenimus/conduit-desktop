import { invoke, listenSync } from "../../lib/electron";
import type { Question } from "./ApprovalQuestionBody";

export const QUESTION_ASKED_EVENT = "mcp:approval_request";
export const QUESTION_ANSWERED_EVENT = "mcp:approval_resolved";

/**
 * Follows the approval queue: `add` for each question asked and for each waiting when it starts,
 * `remove` for each answered. A question answered while the waiting list is on its way is left out of
 * that list, so an answer never comes back as a question.
 */
export function followQuestions(add: (q: Question) => void, remove: (requestId: string) => void, logTag: string): () => void {
  let stopped = false;
  let answeredMeanwhile: Set<string> | null = new Set();
  const offAsked = listenSync<Question>(QUESTION_ASKED_EVENT, ({ payload }) => add(payload));
  const offAnswered = listenSync<{ request_id: string }>(QUESTION_ANSWERED_EVENT, ({ payload }) => {
    answeredMeanwhile?.add(payload.request_id);
    remove(payload.request_id);
  });
  invoke<Question[]>("approval_list_pending")
    .then((pending) => {
      if (stopped || !Array.isArray(pending)) return;
      const answered = answeredMeanwhile ?? new Set<string>();
      pending.filter((q) => !answered.has(q.request_id)).forEach(add);
    })
    .catch((err) => console.warn(`[${logTag}] could not list waiting questions`, err))
    .finally(() => {
      answeredMeanwhile = null;
    });
  return () => {
    stopped = true;
    offAsked();
    offAnswered();
  };
}
