import { Button, Callout } from "../ui";
import { invoke } from "../../lib/electron";
import type { ProviderStatus } from "../../lib/provider-status";
import type { ChatProvider } from "../../lib/chatEvents";
import WithCode from "./WithCode";

const ENGINE_OF = { claude: "claude-code", codex: "codex" } as const;
const PROGRAM_NAMES = { claude: "Claude Code", codex: "Codex" } as const;

export interface ProviderBlock {
  title: string;
  text: string;
  missing: boolean;
  signedOut: boolean;
}

/** Why a chat cannot start on this provider yet, in a line for the start view; null when it can. */
export function providerBlock(provider: ChatProvider, status: ProviderStatus | null): ProviderBlock | null {
  if (status === null) return null;
  const program = PROGRAM_NAMES[provider];
  if (!status.chatStart.allowed) {
    if (status.judgement === "missing") return { title: `${program} is not installed`, text: status.help ?? status.chatStart.message, missing: true, signedOut: false };
    return { title: `${program} needs an update`, text: status.chatStart.message, missing: false, signedOut: false };
  }
  if (status.signIn.state === "signed-out") return { title: `${program} is not signed in`, text: status.help ?? "", missing: false, signedOut: true };
  return null;
}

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
