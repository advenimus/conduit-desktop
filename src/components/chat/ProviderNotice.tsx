import { Button, Callout } from "../ui";
import { invoke } from "../../lib/electron";
import type { ProviderStatus } from "../../lib/provider-status";
import type { ChatProvider } from "../../lib/chatEvents";
import WithCode from "./WithCode";
import { providerBlock } from "../../../electron/services/ai/providers/provider-block";

export { providerBlock };
export type { ProviderBlock } from "../../../electron/services/ai/providers/provider-block";

const ENGINE_OF = { claude: "claude-code", codex: "codex" } as const;

/** The start view's warning for a missing, too old or signed-out Claude Code or Codex, found before the user types. */
export default function ProviderNotice({ provider, status, checking, onCheckAgain, onStartTerminal }: {
  provider: ChatProvider;
  status: ProviderStatus | null;
  checking: boolean;
  onCheckAgain: () => void;
  /** Opens the program in a terminal chat, where it asks for its sign-in; offered only when signed out. */
  onStartTerminal?: () => void;
}) {
  const block = providerBlock(provider, status);
  if (block === null) return null;
  return (
    <Callout
      data-cv-chat-provider-notice=""
      tone="warning"
      size="sm"
      title={block.title}
      className="mt-1 max-w-md text-left"
      actions={
        <>
          {block.signedOut && onStartTerminal && (
            <Button size="sm" variant="secondary" icon="terminal" data-cv-chat-sign-in-terminal="" onClick={onStartTerminal}>
              Open a terminal to sign in
            </Button>
          )}
          {block.missing && (
            <Button size="sm" variant="secondary" onClick={() => void invoke("engine_open_install_docs", { engineType: ENGINE_OF[provider] })}>
              Install steps
            </Button>
          )}
          <Button size="sm" variant="ghost" icon="refresh" loading={checking} loadingLabel="Checking" onClick={onCheckAgain}>
            Check again
          </Button>
        </>
      }
    >
      <WithCode text={block.text} />
    </Callout>
  );
}
