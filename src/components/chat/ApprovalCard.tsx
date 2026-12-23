import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { IconSlot, cx } from "../ui";
import type { Question } from "../ai/ApprovalQuestionBody";
import { isNewServer } from "../../../electron/services/chats/question-words";
import QuestionForm, { titleOf } from "./QuestionForm";

/**
 * A waiting question: the one raised, coloured surface in a chat. What it asks, where and why, then
 * the answers. The same on its tool call row and as a card at the end of the chat.
 */
export default function ApprovalCard({ question, aside, className, ...rest }: {
  question: Question;
  /** Quiet text at the right of the title. */
  aside?: ReactNode;
} & Omit<ComponentPropsWithoutRef<"div">, "children">) {
  const always = question.kind === "always_ask";
  return (
    <div
      role="group"
      aria-label={isNewServer(question.detail) ? "Approval request, new server" : always ? "Approval request, always asks" : "Approval request"}
      data-cv-chat-question={question.request_id}
      className={cx("flex flex-col gap-3 rounded-lg border border-warning-border-strong bg-overlay p-4 text-body", className)}
      {...rest}
    >
      <div className="flex items-start gap-2">
        <IconSlot icon={question.detail.type === "reveal" ? "eye" : "hand"} className={cx("mt-0.5 shrink-0", always ? "text-danger" : "text-warning")} />
        <h3 className="min-w-0 flex-1 text-heading font-semibold text-ink">{titleOf(question)}</h3>
        {aside}
      </div>
      <QuestionForm key={question.request_id} question={question} />
    </div>
  );
}
