import { useEffect, useState } from "react";
import { AlertTriangleIcon } from "../../lib/icons";
import { invoke } from "../../lib/electron";
import { Button, Callout, IconSlot, Spinner } from "../ui";
import EngineLogo from "../ai/EngineLogo";
import TerminalView from "../sessions/TerminalView";
import { useAgentTerminal } from "../ai/useAgentTerminal";
import type { ChatProvider } from "../../lib/chatEvents";

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;
const MODE_NAMES: Record<string, string> = { ask: "Ask", ask_for_changes: "Ask for changes", full_auto: "Full auto" };

function lacks(name: string): string[] {
  return [
    "No rewind",
    "No session cards; sessions open as tabs",
    "Approvals pop up over the window, not in the chat",
    `History is kept by ${name}'s own program, not saved by Conduit`,
  ];
}

/** The external agent approval mode a terminal chat runs under, as Settings shows it. */
function useExternalAgentMode(): string | null {
  const [mode, setMode] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    invoke<{ external_agent_mode?: string }>("settings_get")
      .then((s) => live && setMode(MODE_NAMES[s.external_agent_mode ?? "ask_for_changes"] ?? MODE_NAMES.ask_for_changes))
      .catch(() => {});
    return () => {
      live = false;
    };
  }, []);
  return mode;
}

interface Props {
  /** The terminal chat's own id; its program runs as long as this view is mounted. */
  paneId: string;
  provider: ChatProvider;
  /** Another chat shows; the program keeps running. */
  hidden: boolean;
  onOpenAsNormalChat: () => void;
}

/** A terminal chat: the provider's own program in a terminal pane, gated like an external agent. */
export default function TerminalChatView({ paneId, provider, hidden, onOpenAsNormalChat }: Props) {
  const name = PROVIDER_NAMES[provider];
  const { sessionId, error, loading, retry } = useAgentTerminal(paneId, ENGINE_TYPES[provider], 0);
  const mode = useExternalAgentMode();

  return (
    <div data-cv-chat="" data-cv-terminal-chat={paneId} hidden={hidden} className="flex h-full w-full min-w-0 flex-col bg-editor">
      <div data-cv-chat-header="" className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1.5 border-b border-divider px-4 py-1.5">
        <IconSlot icon="terminal" size={16} className="text-ink-muted" />
        <h1 className="text-body font-semibold text-ink">Terminal chat</h1>
        <span
          data-cv-chat-provider=""
          className="flex h-6 items-center gap-1.5 rounded border border-card-border px-2 text-label text-ink-secondary"
        >
          <EngineLogo type={ENGINE_TYPES[provider]} size={13} />
          {name}
        </span>
        {mode && <span data-cv-terminal-chat-mode="" className="truncate text-meta text-ink-faint">{mode}</span>}
        <span className="flex-1" />
        <Button size="sm" onClick={onOpenAsNormalChat} title={`Ends this terminal chat and starts a normal chat with ${name}`}>
          Open as a normal chat
        </Button>
      </div>
      <Callout data-cv-terminal-chat-strip="" tone="info" size="sm" className="mx-4 my-2 shrink-0">
        <details className="group">
          <summary className="cursor-pointer list-none">
            {mode ? `Works with "Allow external agents" off. Its actions follow the external agent approval mode: ${mode}.` : `${name} runs in its own terminal.`}{" "}
            <span className="whitespace-nowrap text-link hover:underline group-open:hidden">What is different?</span>
          </summary>
          <ul aria-label="What a terminal chat lacks" className="mt-1.5 list-disc space-y-0.5 pl-4">
            {lacks(name).map((item) => (
              <li key={item}>{item}</li>
            ))}
          </ul>
        </details>
      </Callout>
      <div className="min-h-0 flex-1 bg-editor">
        {loading && (
          <div className="flex h-full items-center justify-center gap-2 text-label text-ink-muted">
            <Spinner size={16} />
            Starting {name}...
          </div>
        )}
        {error && (
          <div className="flex h-full items-center justify-center px-4">
            <div className="max-w-sm text-center">
              <AlertTriangleIcon size={32} className="mx-auto mb-3 text-danger" />
              <p role="alert" className="mb-4 text-label text-ink-muted">{error}</p>
              <Button variant="primary" onClick={retry}>
                Retry
              </Button>
            </div>
          </div>
        )}
        {sessionId && (
          <div className="h-full" data-agent-pane={paneId} data-agent-session={sessionId}>
            <TerminalView sessionId={sessionId} isActive={!hidden} isAgentTerminal />
          </div>
        )}
      </div>
    </div>
  );
}
