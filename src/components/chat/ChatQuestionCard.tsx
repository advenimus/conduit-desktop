import { useId, useState, type ReactNode } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { Button, Callout, IconSlot, TextInput, cx } from "../ui";
import { QUESTION_TITLES, QuestionBody, type Question, type ToolCallDetail } from "../ai/ApprovalQuestionBody";
import { toolQuestionTitle } from "./toolActions";
import { ScheduleRows, scheduleQuestionTitle } from "../ai/ScheduleInQuestion";
import { ActionText } from "../ai/ActionText";
import { ALLOW_ONCE_LABEL, DENY_LABEL, THIS_ASSET_LABEL, THIS_ASSET_TOOLTIP, answerVariants } from "../../lib/approvalModes";
import { questionWhy } from "../../../electron/services/chats/question-words";

const ALWAYS_ASKS = "Always asks, in every approval mode.";

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-secondary">{label}</dt>
      <dd className="min-w-0 break-words text-ink allow-select">{children}</dd>
    </>
  );
}

function ToolCallRows({ question, detail }: { question: Question; detail: ToolCallDetail }) {
  return (
    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-label">
      {detail.schedule && <ScheduleRows schedule={detail.schedule} />}
      {detail.summary && !detail.schedule && (
        <Row label="Action">
          <ActionText summary={detail.summary} cut={detail.summary_cut} />
        </Row>
      )}
      {detail.target && !detail.schedule && <Row label="Asset">{detail.target}</Row>}
      <Row label="Vault">{question.vault.name}</Row>
      <Row label="Why">{questionWhy(question.kind === "always_ask" ? "always_ask" : "normal", question.mode)}</Row>
    </dl>
  );
}

export function titleOf(question: Question): string {
  const { detail } = question;
  if (detail.type !== "tool_call") return QUESTION_TITLES[detail.type];
  return detail.schedule ? scheduleQuestionTitle(detail.schedule) : toolQuestionTitle(detail.tool, detail.target);
}

/** A question the chat's agent waits on, answered right in the chat. Nothing is decided by waiting. */
export default function ChatQuestionCard({ question }: { question: Question }) {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();
  const always = question.kind === "always_ask";
  const variants = answerVariants(always);

  const respond = async (answer: { choice: "once" | "asset_in_chat" } | { choice: "deny"; note: string }) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("approval_respond", { request_id: question.request_id, ...answer });
    } catch (err) {
      setError(errorText(err, "Could not send your answer"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div
      role="group"
      aria-label={always ? "Approval request, always asks" : "Approval request"}
      data-cv-chat-question={question.request_id}
      className="flex flex-col gap-2.5 rounded-lg border border-warning-border bg-warning-bg px-3.5 py-3 text-body"
    >
      <h3 className="flex items-center gap-1.5 font-semibold text-ink">
        <IconSlot icon={question.detail.type === "reveal" ? "eye" : "hand"} size={16} className={cx("shrink-0", always ? "text-danger" : "text-warning")} />
        {titleOf(question)}
      </h3>
      {question.detail.type === "tool_call" ? (
        <ToolCallRows question={question} detail={question.detail} />
      ) : (
        <div className="space-y-2 text-label">
          <QuestionBody question={question} />
        </div>
      )}
      {noting ? (
        <div className="flex items-center gap-2">
          <TextInput
            id={noteId}
            aria-label="Note for the agent"
            placeholder="Optional: tell the agent why"
            value={note}
            maxLength={500}
            autoFocus
            onChange={(e) => setNote(e.target.value)}
            disabled={busy}
            className="min-w-0 flex-1"
          />
          <Button variant="ghost" size="sm" onClick={() => setNoting(false)} disabled={busy}>
            Back
          </Button>
          <Button variant="danger" size="sm" onClick={() => void respond({ choice: "deny", note })} loading={busy}>
            {note.trim() ? "Deny with this note" : "Deny"}
          </Button>
        </div>
      ) : (
        <div className="flex flex-wrap items-center gap-2">
          <Button variant={variants.allow} size="sm" onClick={() => void respond({ choice: "once" })} loading={busy} disabled={busy}>
            {ALLOW_ONCE_LABEL}
          </Button>
          {question.choices.includes("asset_in_chat") && (
            <Button variant="secondary" size="sm" title={THIS_ASSET_TOOLTIP} onClick={() => void respond({ choice: "asset_in_chat" })} disabled={busy}>
              {THIS_ASSET_LABEL}
            </Button>
          )}
          <Button variant={variants.deny} size="sm" onClick={() => setNoting(true)} disabled={busy}>
            {DENY_LABEL}
          </Button>
          {always && <span className="text-meta text-ink-secondary">{ALWAYS_ASKS}</span>}
        </div>
      )}
      {error && <Callout tone="danger">{error}</Callout>}
    </div>
  );
}
