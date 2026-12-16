import { useEffect, useId, useState } from "react";
import { invoke, listenSync } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { Button, Callout, Dialog, FieldLabel, TextInput } from "../ui";
import { ALLOW_ONCE_LABEL, DENY_LABEL, THIS_ASSET_LABEL, THIS_ASSET_TOOLTIP, answerVariants } from "../../lib/approvalModes";
import { QUESTION_TITLES, QuestionBody, type Choice, type Question } from "./ApprovalQuestionBody";
import { questionTitle } from "../../../electron/services/chats/question-words";

export type { Choice, Question, RevealDetail, ToolCallDetail, TypeSecretDetail } from "./ApprovalQuestionBody";

export const QUESTION_ASKED_EVENT = "mcp:approval_request";
export const QUESTION_ANSWERED_EVENT = "mcp:approval_resolved";

const CHOICE_LABELS: Record<Exclude<Choice, "deny">, string> = {
  once: ALLOW_ONCE_LABEL,
  asset_in_chat: THIS_ASSET_LABEL,
};

/**
 * Asks the user before an agent goes on. Questions queue and wait until answered here or elsewhere;
 * none is ever answered by time passing.
 */
export default function ApprovalDialog() {
  const [queue, setQueue] = useState<Question[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState("");
  const noteId = useId();

  useEffect(() => {
    // A question from one of Conduit's chats shows in that chat, not here.
    const add = (q: Question) => {
      if (q.chat) return;
      setQueue((qs) => (qs.some((r) => r.request_id === q.request_id) ? qs : [...qs, q]));
    };
    const offAsked = listenSync<Question>(QUESTION_ASKED_EVENT, ({ payload }) => add(payload));
    const offAnswered = listenSync<{ request_id: string }>(QUESTION_ANSWERED_EVENT, ({ payload }) =>
      setQueue((qs) => qs.filter((r) => r.request_id !== payload.request_id)),
    );
    let stopped = false;
    invoke<Question[]>("approval_list_pending")
      .then((pending) => (stopped ? undefined : pending.forEach(add)))
      .catch((err) => console.warn("[approval] could not list waiting questions", err));
    return () => {
      stopped = true;
      offAsked();
      offAnswered();
    };
  }, []);

  const current = queue[0];
  const currentId = current?.request_id;
  useEffect(() => {
    setNote("");
    setError(null);
  }, [currentId]);
  if (!current) return null;

  const respond = async (choice: Choice) => {
    setBusy(true);
    setError(null);
    try {
      const answer = choice === "deny" ? { choice, note } : { choice };
      await invoke("approval_respond", { request_id: current.request_id, ...answer });
      setQueue((qs) => qs.filter((r) => r.request_id !== current.request_id));
    } catch (err) {
      setError(errorText(err, "Could not send your answer"));
    } finally {
      setBusy(false);
    }
  };

  const allowChoices = current.choices.filter((c): c is Exclude<Choice, "deny"> => c !== "deny");
  const variants = answerVariants(current.kind === "always_ask");

  return (
    <Dialog
      open
      title={current.detail.type === "type_secret" ? questionTitle(current.detail) : QUESTION_TITLES[current.detail.type]}
      icon="lock"
      tone="warn"
      width={448}
      layer="stacked"
      hideClose
      closeOnEscape={false}
      onClose={() => void respond("deny")}
      harnessLabel="Agent question"
      footer={
        <>
          {allowChoices.map((choice) => (
            <Button
              key={choice}
              variant={choice === "once" ? variants.allow : "secondary"}
              title={choice === "asset_in_chat" ? THIS_ASSET_TOOLTIP : undefined}
              onClick={() => void respond(choice)}
              loading={busy && choice === "once"}
              disabled={busy}
            >
              {CHOICE_LABELS[choice]}
            </Button>
          ))}
          <Button variant={variants.deny} onClick={() => void respond("deny")} disabled={busy}>
            {DENY_LABEL}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <QuestionBody question={current} />
        <div>
          <FieldLabel htmlFor={noteId}>Note for the agent (optional)</FieldLabel>
          <TextInput id={noteId} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} disabled={busy} />
        </div>
        {queue.length > 1 && <p className="text-meta text-ink-muted">{queue.length - 1} more waiting</p>}
        {error && <Callout tone="danger">{error}</Callout>}
      </div>
    </Dialog>
  );
}
