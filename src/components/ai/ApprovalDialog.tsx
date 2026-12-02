import { useEffect, useId, useState } from "react";
import { invoke, listenSync } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { Button, Callout, Dialog, TextInput } from "../ui";

export type Choice = "once" | "asset_in_chat" | "deny";

export interface RevealDetail {
  type: "reveal";
  secret_kind: "credential" | "secret";
  target_id: string;
  target_name: string;
  owner_name: string | null;
  purpose: string;
}

/** A question from the main process's approval queue (electron/services/approval-queue.ts). */
export interface Question {
  request_id: string;
  kind: "normal" | "always_ask";
  choices: Choice[];
  vault: { id: string; name: string };
  agent_name: string | null;
  detail: RevealDetail;
}

export const QUESTION_ASKED_EVENT = "mcp:approval_request";
export const QUESTION_ANSWERED_EVENT = "mcp:approval_resolved";

const CHOICE_LABELS: Record<Exclude<Choice, "deny">, string> = {
  once: "Allow once",
  asset_in_chat: "This asset in this chat",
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
    const add = (q: Question) => setQueue((qs) => (qs.some((r) => r.request_id === q.request_id) ? qs : [...qs, q]));
    const offAsked = listenSync<Question>(QUESTION_ASKED_EVENT, ({ payload }) => add(payload));
    const offAnswered = listenSync<{ request_id: string }>(QUESTION_ANSWERED_EVENT, ({ payload }) =>
      setQueue((qs) => qs.filter((r) => r.request_id !== payload.request_id)),
    );
    invoke<Question[]>("approval_list_pending")
      .then((pending) => pending.forEach(add))
      .catch((err) => console.warn("[approval] could not list waiting questions", err));
    return () => {
      offAsked();
      offAnswered();
    };
  }, []);

  const current = queue[0];
  if (!current) return null;

  const respond = async (choice: Choice) => {
    setBusy(true);
    setError(null);
    try {
      const answer = choice === "deny" ? { choice, note } : { choice };
      await invoke("approval_respond", { request_id: current.request_id, ...answer });
    } catch (err) {
      setError(errorText(err, "Could not send your answer"));
    } finally {
      setQueue((qs) => qs.filter((r) => r.request_id !== current.request_id));
      setNote("");
      setBusy(false);
    }
  };

  const agent = current.agent_name ?? "An AI agent";
  const { detail } = current;
  const what = detail.owner_name ? `${detail.target_name} on ${detail.owner_name}` : detail.target_name;
  const allowChoices = current.choices.filter((c): c is Exclude<Choice, "deny"> => c !== "deny");

  return (
    <Dialog
      open
      title="Show a secret to an agent?"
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
          <Button onClick={() => void respond("deny")} disabled={busy}>
            Deny
          </Button>
          {allowChoices.map((choice) => (
            <Button
              key={choice}
              variant={choice === "once" ? "primary" : undefined}
              onClick={() => void respond(choice)}
              loading={busy && choice === "once"}
              disabled={busy}
            >
              {CHOICE_LABELS[choice]}
            </Button>
          ))}
        </>
      }
    >
      <div className="space-y-3">
        <p className="text-ink">
          <span className="font-semibold">{agent}</span> wants to see the plain value of{" "}
          <span className="font-semibold">{what}</span> in the vault{" "}
          <span className="font-semibold">{current.vault.name}</span>.
        </p>
        <div className="rounded-md border border-card-border bg-well px-3 py-2">
          <p className="text-label text-ink-faint">Reason it gave</p>
          <p className="text-body text-ink allow-select">{detail.purpose}</p>
        </div>
        <p className="text-body text-ink-muted">
          Agents can type this secret without seeing it. Allow only if the value itself must be shown. The agent waits
          until you answer.
        </p>
        <div className="space-y-1">
          <label htmlFor={noteId} className="text-label text-ink-faint">
            Note for the agent (optional)
          </label>
          <TextInput id={noteId} value={note} maxLength={500} onChange={(e) => setNote(e.target.value)} disabled={busy} />
        </div>
        {queue.length > 1 && <p className="text-label text-ink-faint">{queue.length - 1} more waiting</p>}
        {error && <Callout tone="danger">{error}</Callout>}
      </div>
    </Dialog>
  );
}
