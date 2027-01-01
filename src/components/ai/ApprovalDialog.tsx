import { QuestionActions } from "../common/QuestionActions";
import { useEffect, useId, useState } from "react";
import { invoke } from "../../lib/electron";
import { followQuestions } from "./questionFeed";
import { errorText } from "../../lib/errorText";
import { Button, Callout, Dialog, FieldLabel, TextInput } from "@conduit/design-system";
import { DENY_LABEL, THIS_ASSET_LABEL, THIS_ASSET_TOOLTIP, allowLabel, answerVariants } from "../../lib/approvalModes";
import { QUESTION_TITLES, QuestionBody, asksAlways, questionIcon, type Choice, type Question } from "./ApprovalQuestionBody";
import { questionTitle } from "../../../electron/services/chats/question-words";

export type { Choice, Question, RevealDetail, ToolCallDetail, TypeSecretDetail } from "./ApprovalQuestionBody";

export { QUESTION_ANSWERED_EVENT, QUESTION_ASKED_EVENT } from "./questionFeed";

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
    return followQuestions(add, (requestId) => setQueue((qs) => qs.filter((r) => r.request_id !== requestId)), "approval");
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
  const variants = answerVariants(asksAlways(current));

  return (
    <Dialog
      open
      title={current.detail.type === "type_secret" ? questionTitle(current.detail) : QUESTION_TITLES[current.detail.type]}
      icon={questionIcon(current)}
      tone={asksAlways(current) ? "danger" : "warn"}
      width={448}
      layer="stacked"
      hideClose
      closeOnEscape={false}
      onClose={() => void respond("deny")}
      harnessLabel="Agent question"
      footer={
        <QuestionActions key={current.request_id} id={current.request_id}>
          {allowChoices.map((choice) => (
            <Button
              key={choice}
              variant={choice === "once" ? variants.allow : "secondary"}
              title={choice === "asset_in_chat" ? THIS_ASSET_TOOLTIP : undefined}
              onClick={() => void respond(choice)}
              loading={busy && choice === "once"}
              disabled={busy}
            >
              {choice === "once" ? allowLabel(current.detail) : THIS_ASSET_LABEL}
            </Button>
          ))}
          <Button variant={variants.deny} onClick={() => void respond("deny")} disabled={busy}>
            {DENY_LABEL}
          </Button>
        </QuestionActions>
      }
    >
      <div className="flex flex-col gap-3">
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
