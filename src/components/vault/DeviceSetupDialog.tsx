import { useState, useEffect } from "react";
import { invoke } from "../../lib/electron";
import RecoveryPassphraseDialog from "./RecoveryPassphraseDialog";
import { DesktopIcon, KeyIcon, type IconComponent } from "../../lib/icons";
import { Button, Callout, Dialog, EmptyState, Spinner, TextInput } from "../ui";
import { errorText } from "../../lib/errorText";

const NO_KEY_STORE_NOTE =
  "This computer has no system keyring, so Conduit keeps your team key only until it quits. You'll recover it again each time Conduit starts.";

const NO_KEY_NOTE =
  "Conduit got no key from this computer's secure storage at this start, so it keeps your team key only until it quits. A team key saved here earlier comes back when you quit Conduit and open it again.";

interface DeviceSetupDialogProps {
  onComplete: () => void;
  onSkip: () => void;
}

type SetupMode =
  | "loading"          // Checking if user has existing backup
  | "first-time"       // No backup → generate new identity key
  | "generating"       // Key generation in progress
  | "show-passphrase"  // Show recovery passphrase after generation
  | "choose"           // Has backup → choose recovery method
  | "passphrase"       // Enter recovery passphrase
  | "device-auth"      // Request device authorization
  | "waiting"          // Waiting for device auth approval
  | "success"          // Setup complete
  | "error";           // Error occurred

/**
 * Smart device setup dialog for team vault access.
 *
 * Behavior:
 * - First-time user (no backup exists): generates identity key, shows passphrase
 * - Returning user (backup exists): offers recovery via passphrase or device auth
 *
 * Triggered on-demand when user tries to create/open a team vault, not on app launch.
 */
export default function DeviceSetupDialog({
  onComplete,
  onSkip,
}: DeviceSetupDialogProps) {
  const [mode, setMode] = useState<SetupMode>("loading");
  const [passphrase, setPassphrase] = useState("");
  const [generatedPassphrase, setGeneratedPassphrase] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [pollTimer, setPollTimer] = useState<ReturnType<typeof setInterval> | null>(null);
  const [requestCode, setRequestCode] = useState<string | null>(null);
  // Tracks mode before error so "Back" returns to the right screen
  const [errorReturnMode, setErrorReturnMode] = useState<SetupMode>("first-time");

  const [keyStoreNote, setKeyStoreNote] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    invoke<{ usable: boolean; reason: string } | undefined>("key_store_status")
      .then((status) => {
        if (!cancelled && status && !status.usable) setKeyStoreNote(status.reason === "no-key" ? NO_KEY_NOTE : NO_KEY_STORE_NOTE);
      })
      .catch(() => {});
    return () => { cancelled = true; };
  }, []);

  // On mount, check if user has an existing key backup
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const hasBackup = await invoke<boolean>("identity_key_has_backup");
        if (cancelled) return;
        setMode(hasBackup ? "choose" : "first-time");
      } catch {
        if (!cancelled) setMode("first-time");
      }
    })();
    return () => { cancelled = true; };
  }, []);

  // Clean up poll timer on unmount
  useEffect(() => {
    return () => {
      if (pollTimer) clearInterval(pollTimer);
    };
  }, [pollTimer]);

  const handleGenerateKey = async () => {
    setMode("generating");
    setError(null);
    try {
      const result = await invoke<{ recoveryPassphrase: string }>("identity_key_generate");
      setGeneratedPassphrase(result.recoveryPassphrase);
      setMode("show-passphrase");
    } catch (err) {
      setError(errorText(err, "Failed to generate identity key"));
      setErrorReturnMode("first-time");
      setMode("error");
    }
  };

  const handlePassphraseSaved = () => {
    setGeneratedPassphrase(null);
    setMode("success");
    setTimeout(onComplete, 1500);
  };

  const handleRecoverWithPassphrase = async () => {
    if (!passphrase.trim()) return;

    setLoading(true);
    setError(null);
    try {
      await invoke("identity_key_recover", { passphrase: passphrase.trim() });
      setMode("success");
      setTimeout(onComplete, 1500);
    } catch (err) {
      setError(
        errorText(err, "Invalid recovery passphrase")
      );
      setErrorReturnMode("choose");
      setMode("error");
    } finally {
      setLoading(false);
    }
  };

  const handleRequestDeviceAuth = async () => {
    setLoading(true);
    setError(null);
    try {
      const result = await invoke<{ requestId: string; code: string }>("device_auth_request");
      setRequestCode(result.code);
      setMode("waiting");

      // Poll for approval
      const timer = setInterval(async () => {
        try {
          const status = await invoke<{ status: string; success?: boolean }>(
            "device_auth_check",
            { requestId: result.requestId }
          );

          if (status.status === "approved") {
            clearInterval(timer);
            setPollTimer(null);
            setMode("success");
            setTimeout(onComplete, 1500);
          } else if (status.status === "denied" || status.status === "expired") {
            clearInterval(timer);
            setPollTimer(null);
            setError(
              status.status === "denied"
                ? "Request was denied by the other device"
                : "Request expired. Please try again."
            );
            setErrorReturnMode("choose");
            setMode("error");
          }
        } catch {
          // Polling error — keep trying
        }
      }, 3000);

      setPollTimer(timer);
    } catch (err) {
      setError(
        errorText(err, "Failed to create auth request")
      );
      setErrorReturnMode("choose");
      setMode("error");
    } finally {
      setLoading(false);
    }
  };

  const handleCancel = () => {
    if (pollTimer) {
      clearInterval(pollTimer);
      setPollTimer(null);
    }
    setMode("choose");
    setError(null);
  };

  const handleErrorBack = () => {
    setError(null);
    setMode(errorReturnMode);
  };

  // Recovery passphrase display (after first-time key generation)
  if (mode === "show-passphrase" && generatedPassphrase) {
    return (
      <RecoveryPassphraseDialog
        passphrase={generatedPassphrase}
        onConfirm={handlePassphraseSaved}
      />
    );
  }

  const skip = (
    <Button variant="ghost" onClick={onSkip}>
      Skip for now
    </Button>
  );

  const footer =
    mode === "first-time" ? (
      <>
        {skip}
        <Button variant="primary" onClick={handleGenerateKey}>
          Generate identity key
        </Button>
      </>
    ) : mode === "choose" ? (
      skip
    ) : mode === "passphrase" ? (
      <>
        <Button onClick={handleCancel}>Back</Button>
        <Button variant="primary" onClick={handleRecoverWithPassphrase} disabled={!passphrase.trim()} loading={loading}>
          Recover
        </Button>
      </>
    ) : mode === "error" ? (
      <>
        <Button onClick={handleErrorBack}>Back</Button>
        {skip}
      </>
    ) : undefined;

  return (
    <Dialog
      open
      title="Set up team access"
      description="Set up this device to open team vaults"
      width={440}
      hideClose
      closeOnEscape={false}
      onClose={onSkip}
      footer={footer}
    >

      {mode === "loading" && (
        <div className="flex items-center justify-center py-8">
          <Spinner size={24} className="text-ink-muted" />
        </div>
      )}

      {keyStoreNote && (mode === "first-time" || mode === "choose") && (
        <Callout tone="warning" title="Kept only until Conduit quits">
          {keyStoreNote}
        </Callout>
      )}

      {mode === "first-time" && (
        <p>Conduit creates a key for this device and gives you a recovery passphrase to keep.</p>
      )}

      {mode === "generating" && (
        <div className="flex flex-col items-center gap-3 py-8">
          <Spinner size={24} className="text-ink-muted" />
          <p className="text-ink">Creating your key...</p>
        </div>
      )}

      {mode === "choose" && (
        <>
          <p>You set up a key on another device. Choose how to bring it to this one.</p>
          <RecoveryOption
            icon={KeyIcon}
            title="Enter recovery passphrase"
            description="Use the recovery passphrase you saved"
            onClick={() => setMode("passphrase")}
          />
          <RecoveryOption
            icon={DesktopIcon}
            title="Approve from another device"
            description="Approve access from a device you already use"
            onClick={handleRequestDeviceAuth}
            disabled={loading}
          />
        </>
      )}

      {mode === "passphrase" && (
        <>
          <p>Enter the recovery passphrase you saved when you set up your first device.</p>
          <TextInput
            value={passphrase}
            onChange={(e) => setPassphrase(e.target.value)}
            placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX"
            className="font-mono"
            autoFocus
            onKeyDown={(e) => {
              if (e.key === "Enter") handleRecoverWithPassphrase();
            }}
          />
        </>
      )}

      {mode === "waiting" && (
        <div className="flex flex-col items-center gap-4 py-6">
          <Spinner size={24} className="text-ink-muted" />
          <div className="text-center">
            <p className="text-ink">Waiting for approval...</p>
            <p className="mt-1 text-meta text-ink-muted">Open Conduit on your other device and type this code</p>
          </div>
          {requestCode && (
            <p className="select-all font-mono text-title font-semibold text-ink" data-testid="device-auth-code">
              {requestCode}
            </p>
          )}
          <Button onClick={handleCancel}>Cancel</Button>
        </div>
      )}

      {mode === "success" && (
        <EmptyState icon="circleCheck" title="This device is set up" />
      )}

      {mode === "error" && <Callout tone="danger">{error}</Callout>}
    </Dialog>
  );
}

function RecoveryOption({
  icon: Icon,
  title,
  description,
  onClick,
  disabled,
}: {
  icon: IconComponent;
  title: string;
  description: string;
  onClick: () => void;
  disabled?: boolean;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className="group flex w-full items-center gap-3 rounded-md border border-card-border px-3 py-2 text-left transition-colors hover:border-(--c-control-border) hover:bg-hover disabled:opacity-40"
    >
      <Icon size={16} className="shrink-0 text-ink-muted transition-colors group-hover:text-ink" />
      <span className="min-w-0">
        <span className="block text-ink">{title}</span>
        <span className="block text-meta text-ink-muted">{description}</span>
      </span>
    </button>
  );
}
