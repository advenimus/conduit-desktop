import { Button, EmptyState, SegmentedControl, type SegmentOption } from "../ui";
import ChatReachPicker from "./ChatReachPicker";
import ProviderNotice, { providerBlock } from "./ProviderNotice";
import type { ChatProvider, VaultReach } from "../../lib/chatEvents";
import type { ProviderStatus } from "../../lib/provider-status";

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
const PROVIDER_OPTIONS: ReadonlyArray<SegmentOption<ChatProvider>> = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
];

const EXAMPLES = ["List my SSH hosts", "Open a host and check its disk space", "Find the login for my router"] as const;

/** What the empty chat shows: who answers, what it can reach, a warning if the program is not ready, and things to ask. */
export default function ChatStartView({ provider, reach, carried, status, checking, canStartTerminal, onCheckAgain, onChooseProvider, onChooseReach, onExample, onStartTerminal }: {
  provider: ChatProvider;
  reach: VaultReach;
  /** The provider is the one the last chat used, not one picked. */
  carried: boolean;
  status: ProviderStatus | null;
  checking: boolean;
  canStartTerminal: boolean;
  onCheckAgain: () => void;
  onChooseProvider: (provider: ChatProvider) => void;
  onChooseReach: (reach: VaultReach) => void;
  onExample: (text: string) => void;
  onStartTerminal: () => void;
}) {
  const name = PROVIDER_NAMES[provider];
  const blocked = providerBlock(provider, status) !== null;
  return (
    <EmptyState
      icon="messageChatbot"
      title={<span className="text-title font-semibold text-ink">Chat with {name}</span>}
      description={
        <>
          {name} runs on your own install and can use only Conduit's tools.
          {carried && <span data-cv-chat-carried="" className="mt-0.5 block text-meta text-ink-faint">Starting with {name}, like your last chat.</span>}
        </>
      }
      className="h-full justify-center px-6"
      action={
        <>
          <SegmentedControl data-cv-chat-provider-choice="" aria-label="Provider" className="mt-2" options={PROVIDER_OPTIONS} value={provider} onChange={onChooseProvider} />
          <ProviderNotice provider={provider} status={status} checking={checking} onCheckAgain={onCheckAgain} />
          <div data-cv-chat-examples="" className="mt-3 flex max-w-xl flex-wrap justify-center gap-2">
            {EXAMPLES.map((example) => (
              <Button key={example} size="sm" variant="secondary" onClick={() => onExample(example)}>
                {example}
              </Button>
            ))}
          </div>
          <div className="mt-2 flex flex-col items-center gap-1.5">
            <span className="text-meta text-ink-muted">Can reach</span>
            <ChatReachPicker reach={reach} onChange={onChooseReach} />
          </div>
          {canStartTerminal && !blocked && (
            <Button variant="link" size="sm" data-cv-chat-start-terminal="" onClick={onStartTerminal}>
              Start in a terminal instead
            </Button>
          )}
        </>
      }
    />
  );
}
