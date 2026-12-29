import type { ComponentPropsWithoutRef, ReactNode } from "react";
import { ApprovalCard as Card, type ApprovalFact } from "@conduit/design-system";
import { ACTION_TEXT_CUT, ACTION_TEXT_LABEL, actionText } from "../ai/ActionText";
import { QuestionBody, asksAlways, questionIcon, type Question, type ToolCallDetail } from "../ai/ApprovalQuestionBody";
import { useScheduleFacts } from "../ai/ScheduleInQuestion";
import { isNewServer, questionTitle, questionWhy } from "../../../electron/services/chats/question-words";
import { useQuestionAnswers } from "./useQuestionAnswers";

export function titleOf(question: Question): string {
  return questionTitle(question.detail);
}

function labelOf(question: Question): string {
  if (isNewServer(question.detail)) return "Approval request, new server";
  return question.kind === "always_ask" ? "Approval request, always asks" : "Approval request";
}

/** The title with the asset's name kept whole at the end of a line, so "db-01?" is never split at its dash. */
export function QuestionTitle({ question }: { question: Question }) {
  const title = titleOf(question);
  const target = question.detail.type === "tool_call" ? question.detail.target : null;
  const at = target ? title.lastIndexOf(actionText(target)) : -1;
  return (
    <span data-cv-chat-question-title="">
      {at <= 0 ? (
        title
      ) : (
        <>
          {title.slice(0, at)}
          <span className="inline-block">{title.slice(at)}</span>
        </>
      )}
    </span>
  );
}

function factsOf(question: Question, detail: ToolCallDetail, schedule: readonly ApprovalFact[]): readonly ApprovalFact[] {
  const asset = detail.target && !detail.schedule ? [{ label: "Asset", value: actionText(detail.target) }] : [];
  return [...schedule, ...asset, { label: "Vault", value: question.vault.name }];
}

/** What the call would do, where, and why this chat asks. */
function toolCall(question: Question, detail: ToolCallDetail, schedule: readonly ApprovalFact[]) {
  const summary = detail.schedule ? null : detail.summary;
  // An always-ask question says why next to its answers, unless a secret it could show is the reason.
  const saysWhy = question.kind !== "always_ask" || Boolean(detail.reason);
  return {
    code: summary ? actionText(summary) : undefined,
    codeLabel: ACTION_TEXT_LABEL,
    codeNote: summary && detail.summary_cut ? ACTION_TEXT_CUT : undefined,
    facts: factsOf(question, detail, schedule),
    reason: saysWhy ? questionWhy(question.kind, question.mode, detail) : undefined,
  };
}

type Props = {
  question: Question;
  /** Quiet words at the right of the title. */
  meta?: ReactNode;
} & Omit<ComponentPropsWithoutRef<"div">, "children" | "title">;

function WaitingQuestion({ question, meta, ...rest }: Props) {
  const { detail } = question;
  const { actions, error } = useQuestionAnswers(question);
  const schedule = useScheduleFacts(detail.type === "tool_call" ? detail.schedule : undefined);
  return (
    <Card
      aria-label={labelOf(question)}
      data-cv-chat-question={question.request_id}
      tabIndex={-1}
      icon={questionIcon(question)}
      tone={asksAlways(question) ? "danger" : "warning"}
      title={<QuestionTitle question={question} />}
      meta={meta}
      {...(detail.type === "tool_call" ? toolCall(question, detail, schedule) : { children: <QuestionBody question={question} /> })}
      actions={actions}
      error={error}
      {...rest}
    />
  );
}

/**
 * A waiting question: the one raised, coloured surface in a chat. What it asks, where and why, then
 * the answers. The same on its tool call row and as a card at the end of the chat.
 */
export default function ApprovalCard(props: Props) {
  return <WaitingQuestion key={props.question.request_id} {...props} />;
}
