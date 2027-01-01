import { QuestionActions } from "../common/QuestionActions";
import { useRef, useState, type MouseEvent, type ReactNode } from "react";
import { invoke } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { Button, TextInput } from "@conduit/design-system";
import type { Question } from "../ai/ApprovalQuestionBody";
import { DENY_LABEL, THIS_ASSET_LABEL, THIS_ASSET_TOOLTIP, allowLabel, answerVariants } from "../../lib/approvalModes";
import { isNewServer } from "../../../electron/services/chats/question-words";

const ALWAYS_ASKS = "Always asks, in every approval mode";
const ASKS_IN_EVERY_MODE = "Asks in every approval mode";

/** As long as a slow double click takes. */
const AFTER_BACK_MS = 500;

type Reply = { choice: "once" | "asset_in_chat" } | { choice: "deny"; note: string };

function Answers({ question, busy, back, onReply, onPress, onDeny }: {
  question: Question;
  busy: boolean;
  /** Drawn again after Back, so Deny, which opened the note, takes the keyboard. */
  back: boolean;
  onReply: (reply: Reply) => void;
  /** The pointer goes down on an answer that allows. */
  onPress: (e: MouseEvent) => void;
  onDeny: () => void;
}) {
  const always = question.kind === "always_ask";
  const variants = answerVariants(always);
  const allow = (
    <Button key="allow" variant={variants.allow} size="sm" onMouseDown={onPress} onClick={() => onReply({ choice: "once" })} loading={busy} disabled={busy}>
      {allowLabel(question.detail)}
    </Button>
  );
  const asset = question.choices.includes("asset_in_chat") && (
    <Button key="asset" variant="secondary" size="sm" title={THIS_ASSET_TOOLTIP} onMouseDown={onPress} onClick={() => onReply({ choice: "asset_in_chat" })} disabled={busy}>
      {THIS_ASSET_LABEL}
    </Button>
  );
  const deny = (
    <Button key="deny" variant={variants.deny} size="sm" autoFocus={back} onClick={onDeny} disabled={busy}>
      {DENY_LABEL}
    </Button>
  );
  return (
    <>
      {always ? [deny, allow, asset] : [allow, asset, deny]}
      {always && <span className="text-meta text-ink-muted">{isNewServer(question.detail) ? ASKS_IN_EVERY_MODE : ALWAYS_ASKS}</span>}
    </>
  );
}

/** Takes the place of the answers after Deny, at their height: an optional note for the agent, and the way back. */
function DenyNote({ note, onNote, busy, onBack, onDeny }: { note: string; onNote: (note: string) => void; busy: boolean; onBack: () => void; onDeny: () => void }) {
  return (
    <>
      <TextInput
        size="sm"
        aria-label="Note for the agent"
        placeholder="Optional: tell the agent why"
        value={note}
        maxLength={500}
        autoFocus
        onChange={(e) => onNote(e.target.value)}
        disabled={busy}
        className="min-w-0 grow basis-48"
      />
      <Button variant="ghost" size="sm" onClick={onBack} disabled={busy}>
        Back
      </Button>
      <Button variant="danger" size="sm" onClick={onDeny} loading={busy}>
        {note.trim() ? "Deny with this note" : "Deny"}
      </Button>
    </>
  );
}

/** The answers to a waiting question, and what went wrong when one was sent. Nothing is decided by waiting. */
export function useQuestionAnswers(question: Question): { actions: ReactNode; error: string | null } {
  const [noting, setNoting] = useState(false);
  const [note, setNote] = useState("");
  const [back, setBack] = useState(false);
  const backAt = useRef(-Infinity);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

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

  // The answers come back under the pointer that pressed Back, so the second press of a double click would allow the action.
  const justBack = () => performance.now() - backAt.current < AFTER_BACK_MS;
  const allow = (reply: Reply) => {
    if (!justBack()) void respond(reply);
  };
  // Nor does that press take the keyboard, which Back gave to Deny.
  const keepFocus = (e: MouseEvent) => {
    if (justBack()) e.preventDefault();
  };

  const actions = noting ? (
    <DenyNote
      note={note}
      onNote={setNote}
      busy={busy}
      onBack={() => {
        backAt.current = performance.now();
        setBack(true);
        setNoting(false);
      }}
      onDeny={() => void respond({ choice: "deny", note })}
    />
  ) : (
    <Answers question={question} busy={busy} back={back} onReply={allow} onPress={keepFocus} onDeny={() => setNoting(true)} />
  );
  return { actions: <QuestionActions id={question.request_id}>{actions}</QuestionActions>, error };
}
