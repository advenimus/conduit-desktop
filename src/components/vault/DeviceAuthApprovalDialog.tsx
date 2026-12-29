import { useEffect, useState } from "react";
import { invoke } from "../../lib/electron";
import { Button, Callout, Dialog, EmptyState, FormField, TextInput } from "@conduit/design-system";
import { errorText } from "../../lib/errorText";

interface DeviceAuthApprovalDialogProps {
  requestId: string;
  deviceName: string;
  /** Time left to answer when the window opens. */
  remainingMs: number;
  onClose: () => void;
}

/**
 * Dialog shown on an existing device when another device requests authorization. Approving needs
 * the code the new device shows: the key goes only to the device whose code was typed.
 */
// A Conduit from before typed codes shows none, and only an update or the recovery passphrase gets it the keys.
const NO_CODE_HINT = "No code on the new device? Update Conduit there, or sign in there with your recovery passphrase.";

const SLOW_ANSWER_MS = 10_000;

export default function DeviceAuthApprovalDialog({
  requestId,
  deviceName,
  remainingMs,
  onClose,
}: DeviceAuthApprovalDialogProps) {
  const [loading, setLoading] = useState(false);
  const [result, setResult] = useState<"approved" | "denied" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [slow, setSlow] = useState(false);

  useEffect(() => {
    if (!loading) return;
    const timer = setTimeout(() => setSlow(true), SLOW_ANSWER_MS);
    return () => {
      clearTimeout(timer);
      setSlow(false);
    };
  }, [loading]);

  const [timeUp, setTimeUp] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setTimeUp(true), remainingMs);
    return () => clearTimeout(timer);
  }, [remainingMs]);
  const ranOut = timeUp && !loading && result === null;

  // It asks for an answer, but must not hold the app when no answer can be given.
  const closable = error !== null || slow || ranOut;

  const handleApprove = async () => {
    if (!code.trim()) return;
    setLoading(true);
    setError(null);
    try {
      await invoke("device_auth_approve", { requestId, code: code.trim() });
      setResult("approved");
      setTimeout(onClose, 2000);
    } catch (err) {
      setError(errorText(err, "Failed to approve request"));
    } finally {
      setLoading(false);
    }
  };

  const handleDeny = async () => {
    setLoading(true);
    setError(null);
    try {
      await invoke("device_auth_deny", { requestId });
      setResult("denied");
      setTimeout(onClose, 1500);
    } catch (err) {
      setError(errorText(err, "Failed to deny request"));
    } finally {
      setLoading(false);
    }
  };

  const footer = result ? undefined : ranOut ? (
    <Button onClick={onClose}>Close</Button>
  ) : (
    <>
      {closable && <Button onClick={onClose}>Close</Button>}
      <Button onClick={handleDeny} disabled={loading}>
        Deny
      </Button>
      <Button variant="primary" onClick={handleApprove} loading={loading} disabled={!code.trim()}>
        Approve
      </Button>
    </>
  );

  return (
    <Dialog
      open
      title="Approve a new device"
      width={400}
      hideClose={!closable}
      closeOnEscape={closable}
      onClose={onClose}
      footer={footer}
    >
      {result === "approved" && <EmptyState icon="circleCheck" title="Device approved" />}

      {result === "denied" && <EmptyState icon="close" title="Request denied" />}

      {ranOut && <Callout tone="warning">This request ran out. Ask again on the new device.</Callout>}

      {!result && !ranOut && (
        <>
          <p>
            <span className="font-medium text-ink">{deviceName}</span> is asking for your team vault keys. Approve only if you started this on that device.
          </p>

          <FormField label="Code shown on the new device" description={NO_CODE_HINT}>
            <TextInput
              value={code}
              onChange={(e) => setCode(e.target.value)}
              placeholder="XXXX XXXX XXXX"
              mono
              autoFocus
              onKeyDown={(e) => {
                if (e.key === "Enter") void handleApprove();
              }}
            />
          </FormField>

          {error && <Callout tone="danger">{error}</Callout>}
          {slow && <Callout tone="warning">No answer yet. You can close this window. Your choice may still go through.</Callout>}
        </>
      )}
    </Dialog>
  );
}
