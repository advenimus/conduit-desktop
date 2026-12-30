import { useCallback, useEffect, useState } from "react";
import { invoke } from "../../lib/electron";
import { ENGINE_TYPES, type EngineType } from "../../lib/ai-harnesses";
import { headline, signInLine, versionLine, type ProviderStatus } from "../../lib/provider-status";
import EngineLogo from "../ai/EngineLogo";
import FoldArrow from "../chat/FoldArrow";
import { FOLDED_HEAD } from "../chat/foldedRow";
import { Button, Spinner, StatusText, cx, type StatusTextProps } from "@conduit/design-system";
import { SettingsSection } from "./SettingsSection";

type Statuses = Record<EngineType, ProviderStatus>;

function stateLook(tone: string): Pick<StatusTextProps, "tone" | "dot" | "icon"> {
  if (tone === "ok") return { tone: "success", dot: "connected" };
  if (tone === "unknown") return { tone: "neutral" };
  if (tone === "warn") return { tone: "warning", icon: "alertTriangle" };
  return { tone: "danger", icon: "alertCircle" };
}

function ProviderRow({ engine, status }: { engine: EngineType; status: ProviderStatus }) {
  const signIn = signInLine(status);
  const state = headline(status);
  const hasDetails = status.judgement !== "missing" && (status.path !== null || status.version !== null);
  return (
    <div role="group" aria-label={status.name} data-cv-provider={status.program} className="flex items-start gap-3 border-b border-hairline py-3 last:border-0">
      <EngineLogo type={engine} size={16} className="mt-0.5 shrink-0 text-ink" />
      <div className="min-w-0 flex-1">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-body font-medium text-ink">{status.name}</span>
          <StatusText data-cv-provider-state={state.tone} {...stateLook(state.tone)}>
            {state.text}
          </StatusText>
        </div>
        {signIn && <p className="text-meta text-ink-muted">{signIn}</p>}
        {status.help && <p className="mt-1 text-meta text-ink-secondary">{status.help}</p>}
        {hasDetails && (
          <details className="group mt-1 text-meta text-ink-muted">
            <summary className={cx(FOLDED_HEAD, "w-fit items-center py-0.5 hover:text-ink-secondary")}>
              <FoldArrow />
              Details
            </summary>
            <div className="mt-1 rounded-md bg-well p-3">
              <p>{versionLine(status)}</p>
              {status.path && <p className="truncate font-mono" title={status.path}>{status.path}</p>}
              {status.ownKeyHelp && <p className="mt-1">{status.ownKeyHelp}</p>}
            </div>
          </details>
        )}
        {!hasDetails && status.ownKeyHelp && <p className="mt-1 text-meta text-ink-muted">{status.ownKeyHelp}</p>}
        {status.judgement === "missing" && (
          <Button size="sm" className="mt-2" onClick={() => void invoke("engine_open_install_docs", { engineType: engine })}>
            Install steps
          </Button>
        )}
      </div>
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
    <SettingsSection
      title="Providers on this computer"
      description="Chats run on your own Claude Code or Codex sign-in, which Conduit never sees."
      actions={
        <Button size="sm" variant="ghost" onClick={() => void check(true)} loading={checking} loadingLabel="Checking...">
          Check sign-in
        </Button>
      }
    >
      {failed && <p className="py-3 text-meta text-danger">Conduit could not check the providers.</p>}
      {!statuses && !failed && (
        <div className="flex justify-center py-3">
          <Spinner />
        </div>
      )}
      {statuses && ENGINE_TYPES.map((engine) => statuses[engine] && <ProviderRow key={engine} engine={engine} status={statuses[engine]} />)}
    </SettingsSection>
  );
}
