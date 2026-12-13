import { useEffect, useState } from "react";
import { invoke, listenSync } from "../../lib/electron";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";
import { Button, Callout, Dialog } from "../ui";
import type { TrustAnswer, TrustPromptInfo } from "../../../electron/services/host-trust/trust-prompts";

export type { TrustAnswer, TrustPromptInfo };

export const TRUST_PROMPT_EVENT = "host_trust:prompt";
export const TRUST_PROMPT_RESOLVED_EVENT = "host_trust:resolved";

const LABEL = "text-label text-ink-faint";
const VALUE = "text-body text-ink allow-select break-words";
const MONO = "font-mono text-meta text-ink allow-select break-all";

function formatDate(iso: string): string {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString(undefined, { year: "numeric", month: "short", day: "numeric" });
}

function placeOf(req: TrustPromptInfo): string {
  const host = req.host.includes(":") ? `[${req.host}]` : req.host;
  return `${host}:${req.port}`;
}

function nounOf(req: TrustPromptInfo): string {
  if (req.protocol === "ssh") return "host key";
  return req.hop === "gateway" ? "gateway certificate" : "certificate";
}

function Detail({ label, value, mono }: { label: string; value: string; mono?: boolean }) {
  return (
    <div>
      <p className={LABEL}>{label}</p>
      <p className={mono ? MONO : VALUE}>{value}</p>
    </div>
  );
}

/**
 * Asks whether to trust an SSH host key or RDP certificate this device has not trusted yet, or one that
 * changed. Questions queue; each one times out to Cancel in the main process, which closes it here too.
 */
export default function HostTrustDialog() {
  const [queue, setQueue] = useState<TrustPromptInfo[]>([]);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const add = (req: TrustPromptInfo) => setQueue((q) => (q.some((r) => r.request_id === req.request_id) ? q : [...q, req]));
    const offRequest = listenSync<TrustPromptInfo>(TRUST_PROMPT_EVENT, ({ payload }) => add(payload));
    const offResolved = listenSync<{ request_id: string }>(TRUST_PROMPT_RESOLVED_EVENT, ({ payload }) =>
      setQueue((q) => q.filter((r) => r.request_id !== payload.request_id)),
    );
    invoke<TrustPromptInfo[]>("host_trust_list_pending")
      .then((pending) => pending.forEach(add))
      .catch((err) => console.warn("[host-trust] could not list waiting questions", err));
    return () => {
      offRequest();
      offResolved();
    };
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
  const fingerprintLabel = ssh ? "Fingerprint" : "SHA-256 fingerprint";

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
        <>
          <Button onClick={() => void respond("cancel")} disabled={busy}>
            Cancel
          </Button>
          <Button onClick={() => void respond("once")} disabled={busy}>
            Trust once
          </Button>
          <Button variant={previous ? "danger" : "primary"} onClick={() => void respond("always")} loading={busy}>
            {previous ? "Trust the new one" : "Always trust"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        {previous ? (
          <Callout tone="danger">
            The {noun} of <span className="font-semibold">{placeOf(current)}</span> is not the one you trusted on{" "}
            {formatDate(previous.trusted_at)}. This happens when a server is rebuilt or its {noun} is renewed, but it can also
            mean someone is intercepting the connection. Check with the server's admin before you trust it.
          </Callout>
        ) : (
          <p className="text-ink">
            Conduit has not connected to <span className="font-semibold allow-select">{placeOf(current)}</span>
            {current.connection_name ? <> ({current.connection_name})</> : null} on this device before, or could not verify
            its {noun}.
          </p>
        )}

        <div className="space-y-2 rounded-md border border-card-border bg-well px-3 py-2">
          <Detail label={ssh ? "Key type" : "Issued to"} value={current.description || "(none)"} />
          <Detail label={previous ? `New ${fingerprintLabel.toLowerCase()}` : fingerprintLabel} value={current.fingerprint} mono />
          {previous && <Detail label={`Trusted ${fingerprintLabel.toLowerCase()}`} value={previous.fingerprint} mono />}
        </div>

        <p className="text-body text-ink-muted">
          Compare the fingerprint with the one the server's admin gives you. {previous ? "Trust the new one" : "Always trust"}{" "}
          remembers it on this device for {placeOf(current)}. No answer in a minute counts as Cancel.
        </p>
        {queue.length > 1 && <p className="text-label text-ink-faint">{queue.length - 1} more waiting</p>}
      </div>
    </Dialog>
  );
}
