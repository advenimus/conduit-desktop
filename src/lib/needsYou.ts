import type { Question } from "../components/ai/ApprovalQuestionBody";
import { visibleText } from "../../electron/services/visible-text";
import { chatTitleOf } from "../stores/chatListStore";

/** The chats whose agent waits on the user. */
export function waitingChatIds(questions: readonly Question[]): ReadonlySet<string> {
  return new Set(questions.flatMap((q) => (q.chat ? [q.chat.id] : [])));
}

/** Who asks: the chat by its current name, or the agent outside any chat, its own name marked as its claim. */
export function askerLabel(question: Question): string {
  if (question.chat) return chatTitleOf(question.chat.id, question.chat.name);
  if (!question.agent_name) return "An external agent";
  const name = visibleText(question.agent_name);
  return question.self_declared ? `${name} (self-declared)` : name;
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
