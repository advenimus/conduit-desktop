import { Button, EmptyState, SegmentedControl, type SegmentOption } from "../ui";
import { PROVIDER_LOGO_ICONS } from "../ai/providerLogoIcons";
import ProviderName from "../ai/ProviderName";
import ProviderNotice, { providerBlock } from "./ProviderNotice";
import type { ChatProvider } from "../../lib/chatEvents";
import type { ProviderStatus } from "../../lib/provider-status";
import { NEW_CHAT_EXAMPLES } from "../../../electron/services/chats/start-words";

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;

const PROVIDER_OPTIONS: ReadonlyArray<SegmentOption<ChatProvider>> = [
  { value: "claude", label: <ProviderName provider="claude" /> },
  { value: "codex", label: <ProviderName provider="codex" /> },
];

/** What the empty chat shows: who answers, a warning if the program is not ready, and things to ask. */
export default function ChatStartView({ provider, carried, status, checking, canStartTerminal, onCheckAgain, onChooseProvider, onExample, onStartTerminal }: {
  provider: ChatProvider;
  /** The provider is the one the last chat used, not one picked. */
  carried: boolean;
  status: ProviderStatus | null;
  checking: boolean;
  canStartTerminal: boolean;
  onCheckAgain: () => void;
  onChooseProvider: (provider: ChatProvider) => void;
  onExample: (text: string) => void;
  onStartTerminal: () => void;
}) {
  const name = PROVIDER_NAMES[provider];
  const blocked = providerBlock(provider, status) !== null;
  return (
    <EmptyState
      icon={PROVIDER_LOGO_ICONS[provider]}
      data-cv-chat-start-logo={provider}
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
          <ProviderNotice provider={provider} status={status} checking={checking} onCheckAgain={onCheckAgain} onStartTerminal={canStartTerminal ? onStartTerminal : undefined} />
          <div data-cv-chat-examples="" className="mt-3 flex max-w-xl flex-wrap justify-center gap-2">
            {NEW_CHAT_EXAMPLES.map((example) => (
              <Button key={example} size="sm" variant="secondary" onClick={() => onExample(example)}>
                {example}
              </Button>
            ))}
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
