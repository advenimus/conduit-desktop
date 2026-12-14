import { IconSlot, cx } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";
import QuestionForm, { titleOf } from "./QuestionForm";

export { titleOf };

/**
 * A waiting question with no tool row to open on (a secret a call reveals or types, a Codex question
 * no running call matched), as a card at the end of the chat. Once answered it leaves a receipt.
 */
export default function ChatQuestionCard({ question }: { question: Question }) {
  const always = question.kind === "always_ask";
  return (
    <div
      role="group"
      aria-label={always ? "Approval request, always asks" : "Approval request"}
      data-cv-chat-question={question.request_id}
      data-cv-chat-question-card=""
      className="flex flex-col gap-2.5 rounded-lg border border-warning-border bg-warning-bg px-3.5 py-3 text-body"
    >
      <h3 className="flex items-start gap-1.5 font-semibold text-ink">
        <IconSlot icon={question.detail.type === "reveal" ? "eye" : "hand"} size={16} className={cx("mt-0.5 shrink-0", always ? "text-danger" : "text-warning")} />
        <span className="min-w-0">{titleOf(question)}</span>
      </h3>
      <QuestionForm question={question} />
    </div>
  );
}
