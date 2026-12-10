import type { Question } from "../components/ai/ApprovalQuestionBody";

/** The chats whose agent waits on the user. */
export function waitingChatIds(questions: readonly Question[]): ReadonlySet<string> {
  return new Set(questions.flatMap((q) => (q.chat ? [q.chat.id] : [])));
}

/** Who asks: the chat by its name, or the agent outside any chat, its own name marked as its claim. */
export function askerLabel(question: Question): string {
  if (question.chat) return question.chat.name;
  if (!question.agent_name) return "An external agent";
  return question.self_declared ? `${question.agent_name} (self-declared)` : question.agent_name;
}

/** Allow once and Deny can be answered away from the chat; an always-ask question must be read in full first. */
export function quickAnswers(question: Question): boolean {
  return question.kind === "normal" && question.choices.includes("once") && question.choices.includes("deny");
}

/**
 * A new question gets an in-app notice unless its card is already on screen. A question with no chat
 * pops up over the window by itself.
 */
export function noticeWanted(question: Question, shownChatId: string | null): boolean {
  return question.chat != null && question.chat.id !== shownChatId;
}
