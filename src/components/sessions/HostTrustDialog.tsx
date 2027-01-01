import { QuestionActions } from "../common/QuestionActions";
import { useEffect, useState } from "react";
import { invoke } from "../../lib/electron";
import { followPending } from "../../lib/pendingFeed";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";
import { Button, Callout, Card, Dialog, Fact, FactList } from "@conduit/design-system";
import type { TrustAnswer, TrustPromptInfo } from "../../../electron/services/host-trust/trust-prompts";

export type { TrustAnswer, TrustPromptInfo };

export const TRUST_PROMPT_EVENT = "host_trust:prompt";
export const TRUST_PROMPT_RESOLVED_EVENT = "host_trust:resolved";

/** " on Jan 2, 2026", or nothing when the saved date cannot be read: the file it is in takes any text for one. */
function onDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : ` on ${d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" })}`;
}

const firstUpper = (words: string) => words.charAt(0).toUpperCase() + words.slice(1);

function placeOf(req: TrustPromptInfo): string {
  const host = req.host.includes(":") ? `[${req.host}]` : req.host;
  return `${host}:${req.port}`;
}

function nounOf(req: TrustPromptInfo): string {
  if (req.protocol === "ssh") return "host key";
  return req.hop === "gateway" ? "gateway certificate" : "certificate";
}

/**
 * Asks whether to trust an SSH host key or RDP certificate this device has not trusted yet, or one that
 * changed. Questions queue; each one times out to Cancel in the main process, which closes it here too.
 */
export default function HostTrustDialog() {
  const [queue, setQueue] = useState<TrustPromptInfo[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    return followPending<TrustPromptInfo>({
      asked: TRUST_PROMPT_EVENT,
      resolved: TRUST_PROMPT_RESOLVED_EVENT,
      list: "host_trust_list_pending",
      add: (req) => setQueue((q) => (q.some((r) => r.request_id === req.request_id) ? q : [...q, req])),
      remove: (requestId) => setQueue((q) => q.filter((r) => r.request_id !== requestId)),
      logTag: "host-trust",
    });
  }, []);

  const current = queue[0];
  if (!current) return null;

  const respond = async (answer: TrustAnswer) => {
    setBusy(true);
    try {
      await invoke("host_trust_respond", { request_id: current.request_id, answer });
    } catch (err) {
      toast.error("Answer not sent", errorText(err, "Could not send your answer"));
    } finally {
      setQueue((q) => q.filter((r) => r.request_id !== current.request_id));
      setBusy(false);
    }
  };

  const noun = nounOf(current);
  const previous = current.kind === "changed" ? current.previous : null;
  const ssh = current.protocol === "ssh";
  const fingerprint = ssh ? "fingerprint" : "SHA-256 fingerprint";

  return (
    <Dialog
      open
      title={previous ? `The ${noun} changed` : `Trust this ${noun}?`}
      icon={previous ? "alertTriangle" : "lock"}
      tone={previous ? "danger" : "warn"}
      width={520}
      layer="stacked"
      hideClose
      closeOnEscape={false}
      onClose={() => void respond("cancel")}
      harnessLabel="Server trust"
      footer={
        <QuestionActions key={current.request_id} id={current.request_id}>
          <Button onClick={() => void respond("cancel")} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void respond("once")} disabled={busy}>
            Trust once
          </Button>
          <Button variant={previous ? "danger" : "primary"} onClick={() => void respond("always")} loading={busy}>
            {previous ? "Trust the new one" : "Always trust"}
          </Button>
        </QuestionActions>
      }
    >
      <div className="space-y-4">
        {previous ? (
          <Callout tone="danger">
            The {noun} of <span className="font-mono">{placeOf(current)}</span> is not the one you trusted
            {onDate(previous.trusted_at)}. This happens when a server is rebuilt or its {noun} is renewed, but it can also
            mean someone is intercepting the connection. Check with the server's admin before you trust it.
          </Callout>
        ) : (
          <p className="text-ink wrap-break-word">
            Conduit has not connected to <span className="font-mono allow-select">{placeOf(current)}</span>
            {current.connection_name ? <> ({current.connection_name})</> : null} on this device before, or could not verify
            its {noun}.
          </p>
        )}

        <Card>
          <FactList layout="above">
            <Fact label={ssh ? "Key type" : "Issued to"}>{current.description || "(none)"}</Fact>
            <Fact label={previous ? `New ${fingerprint}` : firstUpper(fingerprint)} mono>{current.fingerprint}</Fact>
            {previous && <Fact label={`Trusted ${fingerprint}`} mono>{previous.fingerprint}</Fact>}
          </FactList>
        </Card>

        <p className="text-ink-muted wrap-break-word">
          Compare the fingerprint with the one the server's admin gives you. {previous ? "Trust the new one" : "Always trust"}{" "}
          remembers it on this device for <span className="font-mono">{placeOf(current)}</span>. No answer in a minute counts as
          Cancel.
        </p>
        {queue.length > 1 && <p className="text-meta text-ink-muted">{queue.length - 1} more waiting</p>}
      </div>
    </Dialog>
  );
}
