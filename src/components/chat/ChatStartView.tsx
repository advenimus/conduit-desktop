import { Button, ListRow, SegmentedControl, type SegmentOption } from "../ui";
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

const MAX_EXAMPLES = 3;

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
    <div data-cv-chat-start={provider} className="flex h-full flex-col justify-center px-6 py-6">
      <div className="mx-auto flex w-full max-w-content flex-col gap-4">
        <div className="flex flex-col gap-1">
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
            <h2 className="text-title font-semibold text-ink">Chat with {name}</h2>
            <SegmentedControl data-cv-chat-provider-choice="" aria-label="Provider" options={PROVIDER_OPTIONS} value={provider} onChange={onChooseProvider} />
          </div>
          <p className="text-body text-ink-muted">
            {name} runs on your own install and can use only Conduit's tools.
            {carried && (
              <>
                {" "}
                <span data-cv-chat-carried="">Starting with {name}, like your last chat.</span>
              </>
            )}
          </p>
        </div>
        <ProviderNotice provider={provider} status={status} checking={checking} onCheckAgain={onCheckAgain} onStartTerminal={canStartTerminal ? onStartTerminal : undefined} />
        <div data-cv-chat-examples="" className="-mx-2 flex flex-col">
          {NEW_CHAT_EXAMPLES.slice(0, MAX_EXAMPLES).map((example) => (
            <ListRow key={example} size="lg" onClick={() => onExample(example)}>
              {example}
            </ListRow>
          ))}
        </div>
        {canStartTerminal && !blocked && (
          <Button variant="link" size="sm" data-cv-chat-start-terminal="" className="self-start" onClick={onStartTerminal}>
            Start in a terminal instead
          </Button>
        )}
      </div>
    </div>
  );
}
