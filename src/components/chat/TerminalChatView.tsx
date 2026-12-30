import { useEffect } from "react";
import { useSettingsStore } from "../../stores/settingsStore";
import { Button, EmptyState, IconSlot, Spinner, Tag, cx } from "@conduit/design-system";
import { CHAT_HEAD, CHAT_TITLE } from "./chatHead";
import EngineLogo from "../ai/EngineLogo";
import { PROVIDER_ENGINES } from "../../lib/ai-harnesses";
import TerminalView from "../sessions/TerminalView";
import { useAgentTerminal } from "./useAgentTerminal";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import type { ChatProvider } from "../../lib/chatEvents";
import { EXTERNAL_AGENTS_PLACE } from "../../../electron/services/settings-pages";
import { MODE_LABELS } from "../../../electron/services/chats/approval-mode-words";

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
const PROGRAM_NAMES = { claude: "Claude Code", codex: "Codex" } as const;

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
  const mode = useSettingsStore((s) => s.externalAgentMode);
  useEffect(() => {
    void useSettingsStore.getState().refresh();
  }, []);
  return mode === null ? null : MODE_LABELS[mode];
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
  const { sessionId, error, loading, retry } = useAgentTerminal(paneId, PROVIDER_ENGINES[provider]);
  const mode = useExternalAgentMode();
  useEffect(() => {
    if (sessionId) useTerminalChatStore.getState().attach(paneId, sessionId);
  }, [paneId, sessionId]);

  return (
    <div data-cv-chat="" data-cv-terminal-chat={paneId} hidden={hidden} className="flex h-full w-full min-w-0 flex-col bg-sheet">
      <div data-cv-chat-header="" className={CHAT_HEAD}>
        <h1 className={cx("shrink-0", CHAT_TITLE)}>Terminal chat</h1>
        <Tag data-cv-chat-provider="">
          <EngineLogo type={PROVIDER_ENGINES[provider]} size={12} />
          {name}
        </Tag>
        {mode && (mode === MODE_LABELS.full_auto ? <Tag tone="warning" data-cv-terminal-chat-mode="">{mode}</Tag> : <span data-cv-terminal-chat-mode="" className="truncate text-meta text-ink-muted">{mode}</span>)}
        <Button size="sm" className="-mr-1.5 ml-auto" onClick={onOpenAsNormalChat} title={`Ends this terminal chat and starts a normal chat with ${name}`}>
          Open as a normal chat
        </Button>
      </div>
      <details data-cv-terminal-chat-strip="" className="group shrink-0 border-b border-hairline px-4 py-1 text-body text-ink-muted">
        <summary className="flex min-h-7 cursor-pointer list-none items-center gap-2 rounded-md focus-ring">
          <IconSlot icon="infoCircle" className="shrink-0" />
          <span className="min-w-0 flex-1">
            {`Runs ${PROGRAM_NAMES[provider]} in a terminal.`}
            {mode && ` It asks as set under ${EXTERNAL_AGENTS_PLACE}: ${mode}.`}{" "}
            <span className="whitespace-nowrap text-link hover:underline group-open:hidden">What is different?</span>
          </span>
        </summary>
        <ul aria-label="What a terminal chat lacks" className="mb-1 list-disc space-y-0.5 pl-10 text-meta">
          {lacks(name).map((item) => (
            <li key={item}>{item}</li>
          ))}
        </ul>
      </details>
      <div className="min-h-0 flex-1 bg-sheet">
        {loading && (
          <div className="flex h-full items-center justify-center text-body text-ink-muted">
            <Spinner size={16} text={`Starting ${name}...`} />
          </div>
        )}
        {error && (
          <EmptyState
            icon="alertTriangle"
            title={`${name} did not start`}
            description={<span role="alert">{error}</span>}
            action={
              <Button variant="primary" onClick={retry}>
                Retry
              </Button>
            }
            className="mx-4 h-full justify-center"
          />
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
