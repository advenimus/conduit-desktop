import { useId, useState, type ReactNode } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { Button, Callout, TextInput } from "../ui";
import { QuestionBody, type Question, type ToolCallDetail } from "../ai/ApprovalQuestionBody";
import { ScheduleRows } from "../ai/ScheduleInQuestion";
import { ActionText } from "../ai/ActionText";
import { DENY_LABEL, THIS_ASSET_LABEL, THIS_ASSET_TOOLTIP, allowLabel, answerVariants } from "../../lib/approvalModes";
import { isNewServer, questionTitle, questionWhy } from "../../../electron/services/chats/question-words";

const ALWAYS_ASKS = "Always asks, in every approval mode";
const ASKS_IN_EVERY_MODE = "Asks in every approval mode";

type Reply = { choice: "once" | "asset_in_chat" } | { choice: "deny"; note: string };

export function titleOf(question: Question): string {
  return questionTitle(question.detail);
}

function Row({ label, children }: { label: string; children: ReactNode }) {
  return (
    <>
      <dt className="text-ink-muted">{label}</dt>
      <dd className="min-w-0 wrap-anywhere text-ink-secondary allow-select">{children}</dd>
    </>
  );
}

const WHERE = "grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-meta";

/** What the call would do, where, and why this chat asks. */
function ToolCallRows({ question, detail }: { question: Question; detail: ToolCallDetail }) {
  const why = questionWhy(question.kind, question.mode, detail);
  return (
    <>
      {detail.summary && !detail.schedule && (
        <ActionText summary={detail.summary} cut={detail.summary_cut} className="rounded-md bg-well px-3 py-2 text-meta text-ink" />
      )}
      <dl className={WHERE}>
        {detail.schedule && <ScheduleRows schedule={detail.schedule} />}
        {detail.target && !detail.schedule && <Row label="Asset">{detail.target}</Row>}
        <Row label="Vault">{question.vault.name}</Row>
      </dl>
      {/* An always-ask question says why next to its answers, unless a secret it could show is the reason. */}
      {(question.kind !== "always_ask" || detail.reason) && <p className="text-meta text-ink-muted">{why}</p>}
    </>
  );
}

function Answers({ question, busy, onReply, onDeny }: { question: Question; busy: boolean; onReply: (reply: Reply) => void; onDeny: () => void }) {
  const always = question.kind === "always_ask";
  const variants = answerVariants(always);
  const allow = (
    <Button key="allow" variant={variants.allow} size="sm" onClick={() => onReply({ choice: "once" })} loading={busy} disabled={busy}>
      {allowLabel(question.detail)}
    </Button>
  );
  const asset = question.choices.includes("asset_in_chat") && (
    <Button key="asset" variant="secondary" size="sm" title={THIS_ASSET_TOOLTIP} onClick={() => onReply({ choice: "asset_in_chat" })} disabled={busy}>
      {THIS_ASSET_LABEL}
    </Button>
  );
  const deny = (
    <Button key="deny" variant={variants.deny} size="sm" onClick={onDeny} disabled={busy}>
      {DENY_LABEL}
    </Button>
  );
  return (
    <div className="flex flex-wrap items-center gap-2">
      {always ? [deny, allow, asset] : [allow, asset, deny]}
      {always && <span className="text-meta text-ink-muted">{isNewServer(question.detail) ? ASKS_IN_EVERY_MODE : ALWAYS_ASKS}</span>}
    </div>
  );
}

/**
 * What a waiting question says and its answers, the same on its tool row and on its card. Deny turns
 * the answers into a note for the agent, in place. Nothing is decided by waiting.
 */
export default function QuestionForm({ question }: { question: Question }) {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const noteId = useId();

  const respond = async (reply: Reply) => {
    setBusy(true);
    setError(null);
    try {
      await invoke("approval_respond", { request_id: question.request_id, ...reply });
    } catch (err) {
      setError(errorText(err, "Could not send your answer"));
    } finally {
      setBusy(false);
    }
  };

  return (
    <>
      {question.detail.type === "tool_call" ? (
        <ToolCallRows question={question} detail={question.detail} />
      ) : (
        <div className="flex flex-col gap-2">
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
        <Answers question={question} busy={busy} onReply={(reply) => void respond(reply)} onDeny={() => setNoting(true)} />
      )}
      {error && <Callout tone="danger">{error}</Callout>}
    </>
  );
}
