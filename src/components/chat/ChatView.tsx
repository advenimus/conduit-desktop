import { useEffect, useState } from "react";
import { Button, EmptyState, IconButton, IconSlot, SegmentedControl, Select, Spinner, type SegmentOption } from "../ui";
import ChatQuestionCard from "./ChatQuestionCard";
import { useChatQuestions } from "./useChatQuestions";
import EngineLogo from "../ai/EngineLogo";
import { listenForChatEvents, useChatStore } from "../../stores/chatStore";
import { useAuthStore } from "../../stores/authStore";
import { useChatListStore } from "../../stores/chatListStore";
import type { ApprovalMode, ChatProvider, ChatTranscript } from "../../lib/chatEvents";
import ChatComposer from "./ChatComposer";
import ChatMessages, { type ChatRewindActions } from "./ChatMessages";
import RewindDialog from "./RewindDialog";
import { toast } from "../common/Toast";
import SavedChatsNotice from "./SavedChatsNotice";
import ChatModelControl from "./ChatModelControl";
import ChatContextChip from "./ChatContextChip";
import ChatWaitingBar from "./ChatWaitingBar";
import ChatModeControl, { FullAutoNote } from "./ChatModeControl";
import ChatPausedBanner from "./ChatPausedBanner";
import ChatReachChips from "./ChatReachChips";
import type { PausedVault, VaultReach } from "../../lib/chatEvents";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { useVaultStore } from "../../stores/vaultStore";
import { unlockSection } from "../vault-panel/useVaultSections";
import { usePausedVaultTrust } from "./usePausedVaultTrust";
import { isVersionRefusal } from "../../lib/providerHelp";

/** A personal vault asks for its password or Touch ID, a team vault for the device's team key. */
function unlockPausedVault(vault: PausedVault): Promise<void> {
  return unlockSection({ kind: vault.kind, name: vault.name, path: vault.path, teamVaultId: vault.kind === "team" ? vault.id : null });
}

const PROVIDER_NAMES = { claude: "Claude", codex: "Codex" } as const;
const ENGINE_TYPES = { claude: "claude-code", codex: "codex" } as const;
const OTHER_PROVIDER = { claude: "codex", codex: "claude" } as const;
const PROVIDER_OPTIONS: ReadonlyArray<SegmentOption<ChatProvider>> = [
  { value: "claude", label: "Claude" },
  { value: "codex", label: "Codex" },
];

function Status({ transcript, open, busy, needsYou, paused }: { transcript: ChatTranscript; open: boolean; busy: boolean; needsYou: boolean; paused: boolean }) {
  if (paused) {
    return (
      <span data-cv-chat-status="paused" className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-selected px-2 text-meta text-ink-secondary">
        <IconSlot icon="history" size={12} />
        Paused
      </span>
    );
  }
  if (needsYou) {
    return (
      <span data-cv-chat-status="needs-you" className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-warning-bg px-2 text-meta text-warning">
        <IconSlot icon="lock" size={12} />
        Needs you
      </span>
    );
  }
  if (busy) {
    return (
      <span data-cv-chat-status="running" className="flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full bg-selected px-2 text-meta text-ink-secondary">
        <Spinner size={12} />
        Running
      </span>
    );
  }
  if (transcript.ended) return <span data-cv-chat-status="ended" className="text-meta text-ink-faint">Ended</span>;
  return open ? <span data-cv-chat-status="ready" className="text-meta text-ink-faint">Ready</span> : null;
}

interface HeaderProps {
  transcript: ChatTranscript;
  chatId: string | null;
  open: boolean;
  busy: boolean;
  needsYou: boolean;
  paused: boolean;
  onNewChat: () => void;
  onChooseProvider: (provider: ChatProvider) => void;
  onChooseModel: (model: string | null) => void;
  onChooseMode: (mode: ApprovalMode) => void;
  onContinueIn: (provider: ChatProvider) => void;
  onChooseReach: (reach: VaultReach) => Promise<void>;
}

function Header({ transcript, chatId, open, busy, needsYou, paused, onNewChat, onChooseProvider, onChooseModel, onChooseMode, onContinueIn, onChooseReach }: HeaderProps) {
  const name = PROVIDER_NAMES[transcript.provider];
  // The name the chat list gives it, so one chat has one name; the list has none until the first message.
  const title = useChatListStore((s) => (chatId === null ? null : s.items.find((c) => c.chatId === chatId)?.title ?? null));
  const other = OTHER_PROVIDER[transcript.provider];
  return (
    <div data-cv-chat-header="" className="flex min-h-11 shrink-0 flex-wrap items-center gap-x-2 gap-y-1 border-b border-divider px-4 py-1.5">
      <h1 className="min-w-0 max-w-[40%] truncate text-body font-semibold text-ink" title={open && title ? title : undefined}>{open ? title ?? "Chat" : "New chat"}</h1>
      <Status transcript={transcript} open={open} busy={busy} needsYou={needsYou} paused={paused} />
      {open ? (
        <span
          data-cv-chat-provider=""
          title={`Start a new chat to use ${PROVIDER_NAMES[other]}`}
          className="flex h-6 items-center gap-1.5 rounded border border-card-border px-2 text-label text-ink-secondary"
        >
          <EngineLogo type={ENGINE_TYPES[transcript.provider]} size={13} />
          {name}
        </span>
      ) : (
        <Select
          data-cv-chat-provider-select=""
          aria-label="Provider"
          wrapperClassName="w-fit! min-w-24 max-w-48 shrink-0"
          className="h-6 text-label"
          value={transcript.provider}
          onChange={(e) => onChooseProvider(e.target.value as ChatProvider)}
        >
          {PROVIDER_OPTIONS.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </Select>
      )}
      <ChatModelControl transcript={transcript} started={open} onChoose={onChooseModel} />
      <ChatModeControl mode={transcript.approvalMode} disabled={transcript.ended} onChoose={onChooseMode} />
      <ChatReachChips reach={transcript.reach} editable={!transcript.ended} onChange={onChooseReach} />
      {transcript.signIn && <span data-cv-chat-sign-in="" className="truncate text-meta text-ink-faint">Signed in with {transcript.signIn}</span>}
      <span className="flex-1" />
      {open && transcript.messages.length > 0 && (
        <IconButton
          data-cv-chat-continue-in={other}
          icon="arrowsExchange"
          label={`Continue in ${PROVIDER_NAMES[other]}`}
          onClick={() => onContinueIn(other)}
          disabled={busy}
          disabledReason="Wait for the reply to finish"
        />
      )}
      <IconButton icon="plus" label="New chat" onClick={onNewChat} disabled={!open} disabledReason="This chat is already new" />
    </div>
  );
}

/** The chat in the pinned Chat tab: the conversation with the agent, streaming as it comes. */
export default function ChatView() {
  const chatId = useChatStore((s) => s.chatId);
  const transcript = useChatStore((s) => s.transcript);
  const pending = useChatStore((s) => s.pending);
  const sendError = useChatStore((s) => s.sendError);
  const send = useChatStore((s) => s.send);
  const newChat = useChatStore((s) => s.newChat);
  const chooseProvider = useChatStore((s) => s.chooseProvider);
  const loadSaved = useChatStore((s) => s.loadSaved);
  // Each account sees only its own saved chats, so the chat shown follows the signed-in account.
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const chooseModel = useChatStore((s) => s.chooseModel);
  const chooseMode = useChatStore((s) => s.chooseApprovalMode);
  const continueIn = useChatStore((s) => s.continueIn);
  const continueChat = useChatStore((s) => s.continueChat);
  const paused = useChatStore((s) => s.paused);
  const lockedVaultId = paused?.lock?.vault.id ?? null;
  const lockedVaultOpen = useVaultStore((s) => lockedVaultId !== null && s.openVaults.some((v) => v.id === lockedVaultId && v.unlocked));
  const unlockLockedVault = () => {
    if (paused?.lock) void unlockPausedVault(paused.lock.vault);
  };
  const trustLockedVault = usePausedVaultTrust(paused, lockedVaultOpen, unlockLockedVault);
  const [continuing, setContinuing] = useState(false);
  const context = useChatStore((s) => s.context);
  const dropContext = useChatStore((s) => s.dropContext);
  const refill = useChatStore((s) => s.refill);
  const switchBack = useChatStore((s) => s.switchBack);
  const chooseReach = useChatStore((s) => s.chooseReach);
  const [rewinding, setRewinding] = useState<{ messageId: string; text: string } | null>(null);

  const shownTerminal = useTerminalChatStore((s) => s.openId);
  const startTerminal = useTerminalChatStore((s) => s.start);

  useEffect(() => listenForChatEvents(), []);
  const questions = useChatQuestions(chatId);
  useEffect(() => {
    void loadSaved();
  }, [loadSaved, userId]);

  const startInTerminal = () => startTerminal(transcript.provider);
  // A terminal chat is refused for the same version, so it is not offered then.
  const versionRefused = sendError !== null && isVersionRefusal(sendError);

  const name = PROVIDER_NAMES[transcript.provider];
  const empty = transcript.messages.length === 0 && questions.length === 0;
  const busy = pending !== null || transcript.running;
  const canContinue = chatId !== null && transcript.ended && transcript.continuable && paused === null;
  const carryOn = (text?: string) => {
    setContinuing(true);
    return continueChat(text).finally(() => setContinuing(false));
  };
  const cards = questions.length > 0 ? questions.map((q) => <ChatQuestionCard key={q.request_id} question={q} />) : null;
  // Only a chat that runs here can go back or switch versions; a saved one that ended is read only.
  const actions: ChatRewindActions | undefined =
    chatId !== null && !transcript.ended
      ? {
          busy,
          onRewind: (messageId, text) => setRewinding({ messageId, text }),
          onSwitchBack: (part) => void switchBack(part).catch((err) => toast.error("Could not switch back", err instanceof Error ? err.message : String(err))),
        }
      : undefined;

  return (
    <div data-cv-chat="" hidden={shownTerminal !== null} className="flex h-full w-full min-w-0 flex-col bg-editor">
      <Header
        transcript={transcript}
        chatId={chatId}
        open={chatId !== null}
        busy={busy}
        needsYou={questions.length > 0}
        paused={paused !== null}
        onNewChat={() => void newChat()}
        onChooseProvider={chooseProvider}
        onChooseModel={(model) => void chooseModel(model)}
        onChooseMode={(mode) => void chooseMode(mode)}
        onContinueIn={(provider) => void continueIn(provider)}
        onChooseReach={chooseReach}
      />
      {chatId === null && transcript.approvalMode === "full_auto" && <FullAutoNote />}
      <SavedChatsNotice />
      <div className="min-h-0 flex-1 overflow-y-auto">
        {empty && pending === null ? (
          <EmptyState
            icon="messageChatbot"
            title={`Chat with ${name}`}
            description={`${name} runs on your own install and can use only Conduit's tools.`}
            className="h-full justify-center px-6"
            action={
              chatId === null && (
                <>
                  <SegmentedControl
                    data-cv-chat-provider-choice=""
                    aria-label="Provider"
                    className="mt-2"
                    options={PROVIDER_OPTIONS}
                    value={transcript.provider}
                    onChange={chooseProvider}
                  />
                  {!versionRefused && (
                    <Button variant="link" size="sm" data-cv-chat-start-terminal="" onClick={startInTerminal}>
                      Start in a terminal instead
                    </Button>
                  )}
                </>
              )
            }
          />
        ) : (
          <ChatMessages transcript={transcript} pending={pending} footer={cards} actions={actions} />
        )}
      </div>
      {context && empty && <ChatContextChip context={context} onRemove={dropContext} />}
      {sendError !== null && chatId === null && !versionRefused && (
        <div data-cv-chat-offer-terminal="" className="flex shrink-0 justify-center px-6 pb-1">
          <Button size="sm" icon="terminal" onClick={startInTerminal}>
            Start a terminal chat instead
          </Button>
        </div>
      )}
      {canContinue && (
        <div data-cv-chat-continue="" className="flex shrink-0 justify-center px-6 pb-1">
          <Button size="sm" icon="playerPlay" onClick={() => void continueChat()}>
            Continue
          </Button>
        </div>
      )}
      {paused && (
        <ChatPausedBanner
          paused={paused}
          busy={continuing}
          onContinue={() => void carryOn()}
          vaultOpen={lockedVaultOpen}
          onUnlock={unlockLockedVault}
          onTrust={trustLockedVault}
        />
      )}
      <ChatWaitingBar questions={questions} />
      <ChatComposer
        placeholder={paused ? "Message the agent. It stays paused until you continue." : `Message ${name}`}
        busy={busy || continuing}
        ended={transcript.ended && paused === null}
        endedText={canContinue ? "Continue the chat to send a message." : undefined}
        error={sendError}
        onSend={(text) => (paused ? carryOn(text) : send(text))}
        refill={refill}
      />
      {rewinding && <RewindDialog messageId={rewinding.messageId} text={rewinding.text} onClose={() => setRewinding(null)} />}
    </div>
  );
}
