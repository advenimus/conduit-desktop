import { useState, useEffect, useRef, type ReactNode } from "react";
import { invoke } from "../../lib/electron";
import { BusyState, Button, EmptyState, TextInput } from "@conduit/design-system";
import { errorText } from "../../lib/errorText";

interface PickerUnlockProps {
  vaultType: "personal" | "team";
  vaultExists: boolean;
  onUnlocked: () => void;
  onShowMain: () => void;
}

export default function PickerUnlock({ vaultType, vaultExists, onUnlocked, onShowMain }: PickerUnlockProps) {
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  // Auto-focus password input
  useEffect(() => {
    if (vaultExists && vaultType === "personal") {
      inputRef.current?.focus();
    }
  }, [vaultExists, vaultType]);

  // Team vault: auto-attempt unlock
  useEffect(() => {
    if (!vaultExists || vaultType !== "team") return;
    let cancelled = false;
    setLoading(true);
    (async () => {
      try {
        await invoke("team_vault_open");
        if (!cancelled) onUnlocked();
      } catch (err) {
        if (!cancelled) {
          setError(errorText(err, "Failed to unlock team vault"));
          setLoading(false);
        }
      }
    })();
    return () => { cancelled = true; };
  }, [vaultType, vaultExists, onUnlocked]);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!password.trim()) return;
    setError(null);
    setLoading(true);
    try {
      await invoke("vault_unlock", { filePath: await invoke<string>("vault_get_path"), masterPassword: password });
      onUnlocked();
    } catch (err) {
      setError(errorText(err, "Wrong password"));
      setLoading(false);
    }
  };

  if (!vaultExists) {
    return (
      <Centered>
        <EmptyState icon="lock" title="No vault configured" action={<Button onClick={onShowMain}>Open Conduit to set up a vault</Button>} />
      </Centered>
    );
  }

  // Team vault: auto-unlock with spinner
  if (vaultType === "team") {
    return (
      <Centered>
        {loading && !error ? (
          <BusyState text="Unlocking team vault..." />
        ) : error ? (
          <EmptyState
            icon="alertCircle"
            title="Could not open the team vault"
            description={<span data-cv-error="" className="text-danger">{error}</span>}
            action={<Button onClick={onShowMain}>Open Conduit</Button>}
          />
        ) : null}
      </Centered>
    );
  }

  // Personal vault: password prompt
  return (
    <Centered>
      <EmptyState icon="lock" title="Vault is locked" className="-mb-4" />
      <form onSubmit={handleSubmit} className="relative flex w-64 flex-col gap-2.5">
        <TextInput
          ref={inputRef}
          type="password"
          value={password}
          onChange={(e) => {
            setPassword(e.target.value);
            setError(null);
          }}
          placeholder="Enter master password..."
          invalid={error !== null}
        />
        <Button
          type="submit"
          variant="primary"
          fullWidth
          disabled={!password.trim()}
          loading={loading}
          loadingLabel="Unlocking..."
        >
          Unlock
        </Button>
        {/* Below the form and outside its height, so nothing moves when it appears. */}
        {error && (
          <p data-cv-error="" role="alert" className="absolute inset-x-0 top-full mt-2.5 text-center text-meta text-danger wrap-break-word">{error}</p>
        )}
      </form>
    </Centered>
  );
}

/** The middle of the window as the eye sees it, a little above its true middle. */
function Centered({ children }: { children: ReactNode }) {
  return <div className="flex h-full flex-col items-center justify-center overflow-y-auto px-6 pb-12">{children}</div>;
}
