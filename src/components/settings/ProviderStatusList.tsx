import { useCallback, useEffect, useState } from "react";
import { invoke } from "../../lib/electron";
import { ENGINE_TYPES, type EngineType } from "../../lib/ai-harnesses";
import { headline, isReady, signInLine, versionLine, type ProviderStatus } from "../../lib/provider-status";
import EngineLogo from "../ai/EngineLogo";
import { Button, cx } from "../ui";
import { HINT, SECTION_LABEL } from "./settings-styles";

type Statuses = Record<EngineType, ProviderStatus>;

function dotTone(status: ProviderStatus): string {
  if (!status.chatStart.allowed) return "bg-danger";
  return isReady(status) ? "bg-success" : "bg-warning";
}

function ProviderRow({ engine, status }: { engine: EngineType; status: ProviderStatus }) {
  const signIn = signInLine(status);
  const state = headline(status);
  const hasDetails = status.judgement !== "missing" && (status.path !== null || status.version !== null);
  return (
    <div role="group" aria-label={status.name} data-cv-provider={status.program} className="flex items-start gap-3 py-2">
      <EngineLogo type={engine} size={16} className="mt-0.5 shrink-0 text-ink" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className={cx("size-2 shrink-0 rounded-full", dotTone(status))} aria-hidden="true" />
          <span className="text-label font-semibold text-ink">{status.name}</span>
          <span data-cv-provider-state={state.tone} className={cx("text-label", state.tone === "ok" ? "text-success" : state.tone === "warn" ? "text-warning" : "text-danger")}>{state.text}</span>
        </div>
        {signIn && <p className="text-meta text-ink-muted">{signIn}</p>}
        {status.help && <p className="mt-1 text-meta text-ink-secondary">{status.help}</p>}
        {hasDetails && (
          <details className="group mt-1 text-meta text-ink-muted">
            <summary className="inline-block cursor-pointer list-none rounded text-ink-faint hover:text-ink-secondary">
              <span className="underline decoration-dotted underline-offset-2 group-open:no-underline">Details</span>
            </summary>
            <p>{versionLine(status)}</p>
            {status.path && <p className="truncate font-mono text-ink-faint" title={status.path}>{status.path}</p>}
            {status.ownKeyHelp && <p className="mt-1 text-ink-faint">{status.ownKeyHelp}</p>}
          </details>
        )}
        {!hasDetails && status.ownKeyHelp && <p className="mt-1 text-meta text-ink-faint">{status.ownKeyHelp}</p>}
      </div>
      {status.judgement === "missing" && (
        <Button size="sm" variant="secondary" className="shrink-0" onClick={() => void invoke("engine_open_install_docs", { engineType: engine })}>
          Install steps
        </Button>
      )}
    </div>
  );
}

/** Each provider's own program on this computer: where, which version, and how it is signed in. */
export default function ProviderStatusList() {
  const [statuses, setStatuses] = useState<Statuses | null>(null);
  const [checking, setChecking] = useState(false);
  const [failed, setFailed] = useState(false);

  const check = useCallback(async (signIn: boolean) => {
    setChecking(true);
    setFailed(false);
    try {
      setStatuses(await invoke<Statuses>("provider_status", { signIn }));
    } catch (err) {
      console.error("Failed to check the provider programs:", err);
      setFailed(true);
    } finally {
      setChecking(false);
    }
  }, []);

  useEffect(() => {
    void check(false);
  }, [check]);

  return (
    <div className="space-y-1 border-t border-divider pt-4">
      <div className="flex items-center justify-between gap-4">
        <label className={SECTION_LABEL}>Providers on this computer</label>
        <Button size="sm" variant="ghost" icon="refresh" onClick={() => void check(true)} loading={checking} loadingLabel="Checking…">
          Check sign-in
        </Button>
      </div>
      <p className={HINT}>
        Chats run on your own Claude Code or Codex, signed in with your own account. Conduit never sees your sign-in.
      </p>
      {failed && <p className="text-meta text-danger">Conduit could not check the providers.</p>}
      {statuses && ENGINE_TYPES.map((engine) => statuses[engine] && <ProviderRow key={engine} engine={engine} status={statuses[engine]} />)}
    </div>
  );
}
