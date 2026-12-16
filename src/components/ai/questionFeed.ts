import { followPending } from "../../lib/pendingFeed";
import type { Question } from "./ApprovalQuestionBody";

export const QUESTION_ASKED_EVENT = "mcp:approval_request";
export const QUESTION_ANSWERED_EVENT = "mcp:approval_resolved";

/** Follows the approval queue; a question answered while the waiting list loads is left out of it. */
export function followQuestions(add: (q: Question) => void, remove: (requestId: string) => void, logTag: string): () => void {
  return followPending<Question>({ asked: QUESTION_ASKED_EVENT, resolved: QUESTION_ANSWERED_EVENT, list: "approval_list_pending", add, remove, logTag });
}
