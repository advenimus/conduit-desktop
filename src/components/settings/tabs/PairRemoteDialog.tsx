import { useEffect, useRef, useState } from "react";
import { invoke, listenSync } from "../../../lib/electron";
import { asPairingView, PAIRING_CHANGED_EVENT, timeLeft, type PairingView } from "../../../lib/pairing";
import { useAuthStore } from "../../../stores/authStore";
import { Button, Dialog, Spinner } from "../../ui";
import { HINT } from "../settings-styles";

interface Props {
  onClose: () => void;
}

/** Counts down to `expiresAt`, once a second. */
function useTimeLeft(expiresAt: number | null): string | null {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    if (expiresAt === null) return;
    const timer = setInterval(() => setNow(Date.now()), 1000);
    return () => clearInterval(timer);
  }, [expiresAt]);
  return expiresAt === null ? null : timeLeft(expiresAt - now);
}

// Starting again cannot change these: the plan, being signed out and the key store stay as they are.
const FINAL_REASONS: ReadonlySet<string> = new Set(["plan", "signed-out", "key-store"]);

const BUSY_TEXT: Partial<Record<PairingView["phase"], string>> = {
  idle: "Getting a code...",
  starting: "Getting a code...",
  saving: "Pairing...",
};

/** The host's side of pairing a phone: QR code, the short code check, and the outcome. */
export default function PairRemoteDialog({ onClose }: Props) {
  const [view, setView] = useState<PairingView>({ phase: "starting" });
  const email = useAuthStore((s) => s.user?.email ?? null);
  const left = useTimeLeft(view.phase === "showing" ? view.expiresAt : null);
  const started = useRef(false);

  const take = (value: unknown) => {
    const next = asPairingView(value);
    if (next) setView(next);
  };

  const start = () => {
    setView({ phase: "starting" });
    void invoke<unknown>("pairing_start").then(take, (err: unknown) => {
      setView({ phase: "failed", reason: "offline", message: err instanceof Error ? err.message : String(err) });
    });
  };

  useEffect(() => {
    const stop = listenSync<unknown>(PAIRING_CHANGED_EVENT, (e) => take(e.payload));
    // React runs this effect twice in development; a second start would replace the QR code a phone may be scanning.
    if (!started.current) {
      started.current = true;
      start();
    }
    return stop;
  }, []);

  const close = () => {
    if (view.phase !== "paired" && view.phase !== "failed") void invoke("pairing_cancel");
    onClose();
  };
  const answer = (match: boolean) => void invoke<unknown>("pairing_confirm", { match }).then(take, () => {});

  const body = (() => {
    switch (view.phase) {
      case "showing":
        return (
          <>
            <img
              src={`data:image/svg+xml,${encodeURIComponent(view.qrSvg)}`}
              alt="Pairing code to scan with Conduit on your phone"
              className="size-48 rounded-md bg-white p-2"
              data-cv-pairing-qr=""
            />
            <p className="text-body text-ink">On your phone, open Conduit, go to Settings, Paired hosts, and scan this.</p>
            <p className={HINT}>
              {email ? `Signed in as ${email}. ` : ""}The code expires in {left}.
            </p>
          </>
        );
      case "comparing":
        return (
          <>
            <p className="text-body text-ink">Check that both screens show this code</p>
            <p className="font-mono text-[40px] leading-[48px] font-semibold tracking-[0.2em] text-ink" data-cv-pairing-code="">
              {view.code}
            </p>
            <p className={HINT}>
              {view.hostConfirmed
                ? "Waiting for your phone to confirm the code too."
                : `Does ${view.remoteName ?? "your phone"} show the same code? If not, choose They differ: someone may be in between.`}
            </p>
          </>
        );
      case "paired":
        return (
          <>
            <p className="text-body font-semibold text-ink">{view.remoteName ?? "Your phone"} is paired</p>
            <p className={HINT}>
              It can now read and answer this computer's chats. It never sees passwords and cannot take over a session.
            </p>
          </>
        );
      case "failed":
        return <p className="text-body text-ink">{view.message}</p>;
      default:
        return (
          <div className="flex items-center gap-2 text-ink-muted">
            <Spinner />
            <span className="text-body">{BUSY_TEXT[view.phase]}</span>
          </div>
        );
    }
  })();

  const footer = (() => {
    if (view.phase === "comparing" && !view.hostConfirmed) {
      return (
        <>
          <Button variant="secondary" onClick={() => answer(false)}>They differ</Button>
          <Button variant="primary" onClick={() => answer(true)}>Codes match</Button>
        </>
      );
    }
    if (view.phase === "paired") return <Button variant="primary" onClick={onClose}>Done</Button>;
    if (view.phase === "failed") {
      if (FINAL_REASONS.has(view.reason)) return <Button variant="primary" onClick={onClose}>Close</Button>;
      return (
        <>
          <Button variant="secondary" onClick={onClose}>Close</Button>
          <Button variant="primary" onClick={start}>Start again</Button>
        </>
      );
    }
    return <Button variant="secondary" onClick={close} disabled={view.phase === "saving"}>Cancel</Button>;
  })();

  return (
    <Dialog open onClose={close} title="Pair your phone" size="sm" layer="stacked" footer={footer} data-cv-pair-remote="">
      <div className="flex flex-col items-center gap-3 py-2 text-center" data-cv-pairing-phase={view.phase}>
        {body}
      </div>
    </Dialog>
  );
}
