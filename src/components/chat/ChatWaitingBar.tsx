import { IconSlot } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";

/** Scrolls to the oldest waiting question in the chat and puts the keyboard on its first answer. */
function jumpTo(question: Question): void {
  const card = document.querySelector<HTMLElement>(`[data-cv-chat-question="${CSS.escape(question.request_id)}"]`);
  if (!card) return;
  card.scrollIntoView({ behavior: "smooth", block: "center" });
  card.querySelector<HTMLButtonElement>("button:not(:disabled)")?.focus({ preventScroll: true });
}

/** The bar above the message box while the chat's agent waits on the user. */
export default function ChatWaitingBar({ questions }: { questions: readonly Question[] }) {
  if (questions.length === 0) return null;
  const label = questions.length === 1 ? "Waiting for your OK" : `Waiting for your OK (${questions.length})`;
  return (
    <div className="flex shrink-0 justify-center px-4 pb-1">
      <button
        type="button"
        data-cv-chat-waiting-bar=""
        onClick={() => jumpTo(questions[0])}
        className="flex items-center gap-1.5 rounded-full border border-warning-border bg-warning-bg px-3 py-1 text-label font-medium text-warning hover:brightness-95"
      >
        <IconSlot icon="lock" size={13} />
        {label}
        <IconSlot icon="arrowUp" size={13} />
      </button>
    </div>
  );
}
