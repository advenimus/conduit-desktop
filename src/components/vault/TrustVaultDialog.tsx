import { useId, useRef, useState } from "react";
import { useTrustStore, type TrustQuestion } from "../../stores/trustStore";
import { errorText } from "../../lib/errorText";
import { toast } from "../common/Toast";
import { WRONG_PASSWORD, useFocusOnWrongPassword } from "./wrongPassword";
import { Button, Callout, Dialog, FormField, PasswordInput } from "@conduit/design-system";

const STAYS_OPEN = {
  personal: "You unlock it once each time Conduit starts. After that it stays open until Conduit quits, even with the window closed or the screen locked.",
  team: "Once you open it, it stays open until Conduit quits, even with the window closed or the screen locked.",
} as const;

const WHAT_ELSE_CHANGES = [
  "Agents can open sessions to its assets and type its passwords into those assets.",
  "Anyone using this computer while Conduit runs can see its passwords.",
  "If external agents are allowed, programs outside Conduit can use it as well.",
  "Showing a password to an agent, deleting an entry, or typing a password anywhere else still asks you every time.",
] as const;

const TRUST_ENDS = {
  personal: "Trust ends by itself if you sign out, change this vault's master password, lose access to it, or no agent uses it for 30 days.",
  team: "Trust ends by itself if you sign out, a team admin turns agent trust off, you lose access to it, or no agent uses it for 30 days.",
} as const;

function AskTrust({ question }: { question: TrustQuestion }) {
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const passwordRef = useRef<HTMLInputElement>(null);
  const wrongPassword = error === WRONG_PASSWORD.again;
  useFocusOnWrongPassword(passwordRef, wrongPassword);
  const changesId = useId();
  const close = () => useTrustStore.getState().stopAsking();
  const { name, vaultId, kind } = question;
  // A team vault has no master password: its team admin's allow stands in for it.
  const needsPassword = kind === "personal";

  const submit = async () => {
    if (busy || (needsPassword && password.length === 0)) return;
    setBusy(true);
    setError(null);
    try {
      await useTrustStore.getState().grant(vaultId, needsPassword ? password : undefined);
      toast.success(`${name} is trusted`, "Agents can use it without asking you to unlock it.");
      close();
    } catch (err) {
      setError(errorText(err, "Couldn't trust this vault. Try again."));
      setBusy(false);
    }
  };

  return (
    <Dialog
      open
      title={`Let agents use ${name}?`}
      tone="warn"
      width={520}
      closeOnEscape
      closeOnScrim
      onClose={close}
      onSubmit={(e) => {
        e.preventDefault();
        void submit();
      }}
      data-cv-trust-dialog=""
      footer={
        <>
          <Button onClick={close} disabled={busy}>
            Cancel
          </Button>
          <Button type="submit" variant="primary" disabled={busy || (needsPassword && password.length === 0)} loading={busy} loadingLabel="Trusting...">
            Trust this vault
          </Button>
        </>
      }
    >
      <p>
        A trusted vault can be used by agents in your chats without asking you to unlock it.
        {!needsPassword && " Your team admin allows agent trust for this team's vaults."}
      </p>
      <div>
        {/* Not a heading: the dialog has one, its title. */}
        <p id={changesId} className="mb-1 font-medium text-ink">
          What changes
        </p>
        <ul aria-labelledby={changesId} className="list-disc space-y-2 pl-4 marker:text-ink-muted">
          {[STAYS_OPEN[kind], ...WHAT_ELSE_CHANGES].map((line) => (
            <li key={line}>{line}</li>
          ))}
        </ul>
      </div>
      <p className="text-meta text-ink-muted">
        {TRUST_ENDS[kind]} You can turn it off any time with one click on its Trusted badge.
      </p>
      {needsPassword && (
        <FormField label={`Master password for ${name}`} error={wrongPassword ? error : undefined}>
          <PasswordInput ref={passwordRef} value={password} onChange={(e) => setPassword(e.target.value)} placeholder="Type it to confirm" autoFocus disabled={busy} />
        </FormField>
      )}
      {error && !wrongPassword && <Callout tone="danger">{error}</Callout>}
    </Dialog>
  );
}

/** Granting trust: a plain warning of what agents can then do, and a personal vault's master password again. */
export default function TrustVaultDialog() {
  const question = useTrustStore((s) => s.asking);
  if (question === null) return null;
  return <AskTrust key={question.vaultId} question={question} />;
}
