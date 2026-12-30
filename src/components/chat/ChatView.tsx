import { useEffect, useMemo, useRef, useState } from "react";
import type { Question } from "../ai/ApprovalQuestionBody";
import { Button, EmptyState, IconButton, InlineNote, RevealText, Spinner, StatusText, cx } from "@conduit/design-system";
import ChatQuestionCard from "./ChatQuestionCard";
import { useChatQuestions } from "./useChatQuestions";
import { useFocusAfterAnswer } from "./useFocusAfterAnswer";
import { useStickToBottom } from "../../hooks/useStickToBottom";
import { NEW_CHAT_DRAFT, chatDrafts, chatPaneOnScreen, listenForChatEvents, useChatStore } from "../../stores/chatStore";
import { useMemorySwitchStore } from "../../stores/memorySwitchStore";
import { useAuthStore } from "../../stores/authStore";
import type { ChatProvider, ChatTranscript } from "../../lib/chatEvents";
import ChatColumn, { ChatFade, SCROLL_ROOM } from "./ChatColumn";
import ChatComposer from "./ChatComposer";
import ChatMessages, { endsOnError, type ChatRewindActions } from "./ChatMessages";
import type { MemoryOfferActions } from "./ChatMemoryNotes";
import { startNewVault } from "../../lib/newVaultFlow";
import { HOME_OFFER_NAME } from "../../lib/memory";
import RewindDialog from "./RewindDialog";
import { toast } from "../common/Toast";
import { invoke } from "../../lib/electron";
import SavedChatsNotice from "./SavedChatsNotice";
import ChatModelPicker from "./ChatModelPicker";
import ChatContextChip from "./ChatContextChip";
import ChatJumpButton from "./ChatJumpButton";
import { questionRow } from "../../../electron/services/chats/question-rows";
import ChatModeControl, { FullAutoNote } from "./ChatModeControl";
import ChatPausedBanner from "./ChatPausedBanner";
import ChatWaitingList from "./ChatWaitingList";
import { useWaitingMessages } from "./useWaitingMessages";
import ChatReachChips from "./ChatReachChips";
import { ChatMemoryChoice, MemoryOffTag } from "./ChatMemoryChoice";
import ChatStartView from "./ChatStartView";
import { providerBlock } from "./ProviderNotice";
import { RenameChatDialog } from "../chat-list/ChatDialogs";
import { useChatListStore } from "../../stores/chatListStore";
import { providerStatus, useProviderStatusStore } from "../../stores/providerStatusStore";
import { chatName } from "../../lib/chatName";
import type { PausedVault } from "../../lib/chatEvents";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { useVaultStore } from "../../stores/vaultStore";
import { unlockSection } from "../vault-panel/useVaultSections";
import { usePausedVaultTrust } from "./usePausedVaultTrust";
import { isVersionRefusal } from "../../lib/providerHelp";
import { errorText } from "../../lib/errorText";

/** A personal vault asks for its password or Touch ID, a team vault for the device's team key. */
function unlockPausedVault(vault: PausedVault): Promise<void> {
  return unlockSection({ kind: vault.kind, name: vault.name, path: vault.path, teamVaultId: vault.kind === "team" ? vault.id : null });
}

import { PROVIDER_NAMES } from "./ModelMenu";
import ChatHeaderMenu from "./ChatHeaderMenu";
import { CHAT_HEAD, CHAT_TITLE } from "./chatHead";
import type { ChatListEntry } from "../../lib/chatGroups";

function sameRows(a: ReadonlyMap<string, Question>, b: ReadonlyMap<string, Question>): boolean {
  if (a.size !== b.size) return false;
  for (const [row, q] of a) if (b.get(row) !== q) return false;
  return true;
}

/** The one live mark while a reply is being written. */
function WorkingSpinner({ className }: { className?: string }) {
  return <Spinner size={16} className={className} />;
}

function Status({ transcript, open, busy, needsYou, paused }: { transcript: ChatTranscript; open: boolean; busy: boolean; needsYou: boolean; paused: boolean }) {
  if (paused) return <StatusText data-cv-chat-status="paused" icon="pauseCircle">Paused</StatusText>;
  if (needsYou) return <StatusText data-cv-chat-status="needs-you" tone="warning" icon="hand">Needs you</StatusText>;
  if (busy) return <StatusText data-cv-chat-status="running">Running</StatusText>;
  if (transcript.ended) return <StatusText data-cv-chat-status="ended">Ended</StatusText>;
  // Ready is the quiet default, so it says nothing on screen.
  return open ? <span data-cv-chat-status="ready" className="sr-only">Ready</span> : null;
}

interface HeaderProps {
  transcript: ChatTranscript;
  open: boolean;
  /** The chat's name: the user's own, else the one made from its first message, else that message; "New chat" before one starts. */
  title: string;
  /** The title is the name a small model made: it comes in with a short reveal. */
  titleMade: boolean;
  /** The chat shown; another chat's title never plays the reveal. */
  chatId: string | null;
  busy: boolean;
  needsYou: boolean;
  paused: boolean;
  /** The chat as the list holds it, once it has a message to act on; null before. */
  entry: ChatListEntry | null;
  onNewChat: () => void;
  onRename: () => void;
}

/** The chat's name and state, with New chat; its model, effort, mode and reach sit in the message box. */
function Header({ transcript, open, title, titleMade, chatId, busy, needsYou, paused, entry, onNewChat, onRename }: HeaderProps) {
  const useMemory = useMemorySwitchStore((s) => s.on);
  const chosen = open && transcript.memoryOff;
  return (
    <div data-cv-chat-header="" className={CHAT_HEAD}>
      <div className="flex min-w-0 flex-1 items-center gap-2">
        <h1 className="flex min-w-0">
          {open ? (
            <Button variant="ghost" size="sm" data-cv-chat-title="" title="Rename this chat" onClick={onRename} className="-ml-2.25 -mr-2 min-w-0">
              <span className={cx("truncate", CHAT_TITLE)}>
                <RevealText key={chatId ?? "new"} text={title} reveal={titleMade} />
              </span>
            </Button>
          ) : (
            <span className={cx("truncate", CHAT_TITLE)}>
              <RevealText key={chatId ?? "new"} text={title} reveal={titleMade} />
            </span>
          )}
        </h1>
        <Status transcript={transcript} open={open} busy={busy} needsYou={needsYou} paused={paused} />
        {(chosen || !useMemory) && <MemoryOffTag chosen={chosen} />}
      </div>
      <div className="-mr-1.5 flex shrink-0 items-center gap-0.5">
        <IconButton icon="compose" label="New chat" onClick={onNewChat} disabled={!open} disabledReason="This chat is already new" />
        <ChatHeaderMenu entry={entry} onRename={onRename} />
      </div>
    </div>
  );
}

/**
 * The chat in the pinned Chat tab: the conversation with the agent, streaming as it comes. `visible`:
 * the tab is shown; a newest-chat load that got no answer is asked again when it is shown again.
 */
export default function ChatView({ visible = true }: { visible?: boolean }) {
  const chatId = useChatStore((s) => s.chatId);
  // Message ids repeat from chat to chat (m0, m1...), so the messages are drawn afresh for each chat shown.
  const shownChat = useChatStore((s) => s.draft);
  const transcript = useChatStore((s) => s.transcript);
  const pending = useChatStore((s) => s.pending);
  const sendError = useChatStore((s) => s.sendError);
  const send = useChatStore((s) => s.send);
  const stop = useChatStore((s) => s.stop);
  const newChat = useChatStore((s) => s.newChat);
  const chooseProvider = useChatStore((s) => s.chooseProvider);
  const loadSavedFor = useChatStore((s) => s.loadSavedFor);
  // Each account sees only its own saved chats, so the chat shown follows the signed-in account.
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const drafts = useMemo(() => chatDrafts(userId), [userId]);
  const chooseModel = useChatStore((s) => s.chooseModel);
  const chooseEffort = useChatStore((s) => s.chooseEffort);
  const chooseMode = useChatStore((s) => s.chooseApprovalMode);
  const continueChat = useChatStore((s) => s.continueChat);
  const paused = useChatStore((s) => s.paused);
  const lockedVaultId = paused?.lock?.vault.id ?? null;
  const lockedVaultOpen = useVaultStore((s) => lockedVaultId !== null && s.openVaults.some((v) => v.id === lockedVaultId && v.unlocked));
  const unlockLockedVault = () => {
    if (paused?.lock) void unlockPausedVault(paused.lock.vault);
  };
  const trustLockedVault = usePausedVaultTrust(paused, lockedVaultOpen, unlockLockedVault);
  // This view stays mounted while the open chat changes: what it holds for a chat names that chat.
  const [continuingChat, setContinuingChat] = useState<string | null>(null);
  const continuing = continuingChat !== null && continuingChat === chatId;
  const context = useChatStore((s) => s.context);
  const dropContext = useChatStore((s) => s.dropContext);
  const refill = useChatStore((s) => s.refill);
  const switchBack = useChatStore((s) => s.switchBack);
  const chooseReach = useChatStore((s) => s.chooseReach);
  const chooseMemoryOff = useChatStore((s) => s.chooseMemoryOff);
  const [rewinding, setRewinding] = useState<{ chatId: string; messageId: string; text: string } | null>(null);

  const shownTerminal = useTerminalChatStore((s) => s.openId);
  const startTerminal = useTerminalChatStore((s) => s.start);

  const pane = useRef<HTMLDivElement>(null);
  useEffect(() => listenForChatEvents(), []);
  const waiting = useWaitingMessages(chatId);
  // The pane's own box and not `visible`, which is false in a split beside a focused session. A hidden tab has no box.
  useEffect(() => {
    if (!pane.current) return;
    const box = new ResizeObserver(([{ contentRect }]) => chatPaneOnScreen(contentRect.width > 0 && contentRect.height > 0));
    box.observe(pane.current);
    return () => box.disconnect();
  }, []);
  const refreshMemorySwitch = useMemorySwitchStore((s) => s.refresh);
  useEffect(() => {
    void refreshMemorySwitch();
    const onVisible = () => document.visibilityState === "visible" && void refreshMemorySwitch();
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  }, [refreshMemorySwitch]);
  const questions = useChatQuestions(chatId);
  useFocusAfterAnswer(pane, questions);
  const scroller = useRef<HTMLDivElement>(null);
  const scroll = useStickToBottom(scroller, chatId ?? "new");
  useEffect(() => {
    void loadSavedFor(userId);
  }, [loadSavedFor, userId, visible]);

  const startInTerminal = () => startTerminal(transcript.provider);
  /** A model of the other provider, offered only before the chat starts: the new chat switches to it. */
  const switchProvider = async (provider: ChatProvider, model: string | null) => {
    chooseProvider(provider);
    await chooseModel(model);
  };
  // A terminal chat is refused for the same version, so it is not offered then.
  const versionRefused = sendError !== null && isVersionRefusal(sendError);

  const installs = useProviderStatusStore((s) => s.statuses);
  const checkingInstalls = useProviderStatusStore((s) => s.checking);
  const checkInstalls = useProviderStatusStore((s) => s.check);
  const fillDraft = useChatStore((s) => s.fillDraft);
  const providerCarried = useChatStore((s) => s.providerCarried);
  const listed = useChatListStore((s) => s.items.find((i) => i.chatId === chatId) ?? null);
  const listedTitle = listed?.title ?? null;
  const [renamingChat, setRenamingChat] = useState<string | null>(null);

  const name = PROVIDER_NAMES[transcript.provider];
  const empty = transcript.messages.length === 0 && questions.length === 0;
  const isNew = chatId === null;
  // Asked again when a terminal chat closes: that is where the user signs the program in.
  useEffect(() => {
    if (isNew && empty && shownTerminal === null) void checkInstalls(transcript.provider);
  }, [isNew, empty, transcript.provider, shownTerminal, checkInstalls]);
  const blocked = isNew ? providerBlock(transcript.provider, providerStatus(installs, transcript.provider)) : null;
  const firstMessage = transcript.messages.find((m) => m.role === "user");
  const title = isNew ? "New chat" : listedTitle ?? (firstMessage?.role === "user" ? chatName(transcript.provider, firstMessage.text) : "Chat");
  const renameChat = (next: string) => {
    setRenamingChat(null);
    if (chatId === null || next === title) return;
    useChatListStore.getState().mark(chatId, { name: next }).catch((err) => toast.error("Could not rename the chat", errorText(err, "Conduit could not do it.")));
  };
  // Between two replies nothing runs for a moment, but a waiting message is on its way.
  const busy = pending !== null || transcript.running || waiting.sending;
  const closed = transcript.ended || paused !== null;
  const working = chatId !== null && busy && !closed;
  // A Send now opens a closed chat again.
  const opening = continuing || (closed && waiting.sending);
  const headerEntry: ChatListEntry | null =
    chatId !== null && transcript.messages.length > 0
      ? {
          id: chatId,
          kind: "native",
          provider: transcript.provider,
          title,
          updatedAt: listed?.updatedAt ?? 0,
          pinned: listed?.pinned ?? false,
          archived: listed?.archived ?? false,
          activity: busy ? "running" : "idle",
        }
      : null;
  const canContinue = chatId !== null && transcript.ended && transcript.continuable && paused === null;
  const carryOn = (text?: string) => {
    const continued = chatId;
    setContinuingChat(continued);
    return continueChat(text).finally(() => setContinuingChat((c) => (c === continued ? null : c)));
  };
  // The banner says why the chat paused, so the note the pause left in the transcript waits until it is gone.
  const lastMessage = transcript.messages[transcript.messages.length - 1];
  const shownTranscript: ChatTranscript =
    paused?.lock && lastMessage?.role === "note" && lastMessage.tone === "info" ? { ...transcript, messages: transcript.messages.slice(0, -1) } : transcript;
  // A question opens on its tool call row when the chat shows that row; any other waits as a card at the end.
  // The rows' map is kept while they stay the same, so a streamed part does not draw every reply again.
  const shownRows = useRef<ReadonlyMap<string, Question>>(new Map());
  const { onRows, unrowed } = useMemo(() => {
    const rows = new Map<string, Question>();
    const rest: Question[] = [];
    for (const q of questions) {
      const row = questionRow(shownTranscript.messages, q);
      if (row !== null && !rows.has(row)) rows.set(row, q);
      else rest.push(q);
    }
    if (!sameRows(rows, shownRows.current)) shownRows.current = rows;
    return { onRows: shownRows.current, unrowed: rest };
  }, [questions, shownTranscript.messages]);
  const cards = unrowed.length > 0 ? unrowed.map((q) => <ChatQuestionCard key={q.request_id} question={q} />) : null;
  // Only a chat that runs here can go back or switch versions; one that ended keeps Rewind in the menu, off, with the reason.
  // The message rows are memoized, so what they are handed stays the same object while it means the same.
  const ended = transcript.ended;
  const actions = useMemo<ChatRewindActions | undefined>(
    () =>
      chatId !== null
        ? {
            busy,
            ended,
            onRewind: (messageId, text) => setRewinding({ chatId, messageId, text }),
            onSwitchBack: (part) => void switchBack(part).catch((err) => toast.error("Could not switch back", errorText(err, "Conduit could not do it."))),
          }
        : undefined,
    [chatId, busy, ended, switchBack],
  );

  // Undo is the user's own action on their vault, so it works in a saved chat that ended, too.
  const undoMemory = useMemo(
    () =>
      chatId !== null
        ? (note: string) =>
            void invoke("memory_undo", { chatId, noteId: note }).catch((err) => toast.error("Could not undo", errorText(err, "Conduit could not do it.")))
        : undefined,
    [chatId],
  );

  const keepMemory = useMemo(
    () =>
      chatId !== null
        ? (note: string) =>
            void invoke("memory_keep_note", { chatId, noteId: note }).catch((err) => toast.error("Could not keep it", errorText(err, "Conduit could not do it.")))
        : undefined,
    [chatId],
  );

  // The card offering a personal vault for memories: the user's own answer, so it works in a saved chat too.
  const memoryOffer = useMemo<MemoryOfferActions | undefined>(
    () =>
      chatId !== null
        ? {
            onCreate: (offerId) => void startNewVault({ name: HOME_OFFER_NAME, memoryOffer: { chatId, offerId } }),
            onDecline: (offerId) =>
              void invoke("memory_offer_decline", { chatId, offerId }).catch((err) => toast.error("Could not answer", errorText(err, "Conduit could not do it."))),
          }
        : undefined,
    [chatId],
  );

  return (
    <div ref={pane} data-cv-chat="" hidden={shownTerminal !== null} className="@container/chat flex h-full w-full min-w-55 flex-col bg-sheet">
      <Header
        transcript={transcript}
        open={chatId !== null}
        title={title}
        titleMade={!isNew && listed?.autoTitled === true}
        chatId={chatId}
        busy={busy}
        needsYou={questions.length > 0}
        paused={paused !== null}
        entry={headerEntry}
        onNewChat={() => void newChat()}
        onRename={() => setRenamingChat(chatId)}
      />
      <ChatColumn>
        <SavedChatsNotice />
      </ChatColumn>
      <div className="relative flex min-h-0 flex-1 flex-col">
      <div ref={scroller} className={cx("min-h-0 flex-1 overflow-y-auto", SCROLL_ROOM)}>
        {empty && pending === null ? (
          isNew ? (
            <ChatStartView
              provider={transcript.provider}
              carried={providerCarried}
              status={providerStatus(installs, transcript.provider)}
              checking={checkingInstalls}
              canStartTerminal={!versionRefused}
              onCheckAgain={() => void checkInstalls(transcript.provider)}
              onChooseProvider={chooseProvider}
              onExample={fillDraft}
              onStartTerminal={startInTerminal}
            />
          ) : (
            <EmptyState title={`Chat with ${name}`} description={`${name} runs on your own install and can use only Conduit's tools.`} className="mx-6 h-full justify-center" />
          )
        ) : (
          <ChatMessages key={shownChat} transcript={shownTranscript} scroller={scroller} scroll={scroll} pending={pending} footer={cards} waiting={onRows} actions={actions} onUndoMemory={undoMemory} onKeepMemory={keepMemory} memoryOffer={memoryOffer} onContinue={canContinue ? () => void carryOn() : undefined} continuing={opening} />
        )}
      </div>
      <ChatFade />
      {!empty && <ChatJumpButton scroller={scroller} scroll={scroll} questions={questions} chatKey={chatId ?? "new"} />}
      </div>
      {context && empty && <ChatContextChip context={context} onRemove={dropContext} />}
      {sendError !== null && chatId === null && !versionRefused && (
        <ChatColumn data-cv-chat-offer-terminal="" className="pb-2">
          <Button size="sm" icon="terminal" onClick={startInTerminal}>
            Start a terminal chat instead
          </Button>
        </ChatColumn>
      )}
      {canContinue && !endsOnError(shownTranscript.messages) && (
        <ChatColumn data-cv-chat-continue="" className="pb-2">
          <Button size="sm" icon="playerPlay" onClick={() => void carryOn()} loading={opening}>
            Continue
          </Button>
        </ChatColumn>
      )}
      {paused && (
        <ChatPausedBanner
          paused={paused}
          busy={opening}
          onContinue={() => void carryOn()}
          vaultOpen={lockedVaultOpen}
          onUnlock={unlockLockedVault}
          onTrust={trustLockedVault}
        />
      )}
      <ChatComposer
        draftKey={chatId ?? NEW_CHAT_DRAFT}
        drafts={drafts}
        placeholder={paused ? "Message the agent. It stays paused until you continue." : `Message ${name}`}
        busy={opening || (chatId === null && pending !== null)}
        ended={transcript.ended && paused === null}
        endedText={canContinue ? "Continue the chat to reply" : undefined}
        error={sendError}
        blockedReason={blocked?.title ?? null}
        onSend={(text) => (paused ? carryOn(text) : send(text))}
        onStop={working ? () => void stop() : undefined}
        onSendNow={working ? waiting.sendTextNow : undefined}
        onEditNewest={waiting.editNewest}
        over={(focusBox) => (
          <ChatWaitingList
            key={shownChat}
            list={waiting.list}
            name={name}
            working={working}
            readsNext={transcript.running && !closed && !waiting.list.held && waiting.list.messages.every((m) => m.state === "waiting")}
            noEdit={transcript.ended && paused === null ? "Continue the chat to edit this" : undefined}
            onSendNow={waiting.sendNow}
            onEdit={waiting.edit}
            onRemove={waiting.remove}
            focusBox={focusBox}
          />
        )}
        refill={refill}
        status={
          busy && !paused && questions.length === 0 ? (
            <InlineNote data-cv-chat-working="" icon={WorkingSpinner} size="sm" className="mb-1.5">
              {name} is working
            </InlineNote>
          ) : chatId === null && transcript.approvalMode === "full_auto" ? (
            <FullAutoNote />
          ) : null
        }
        controls={(focusBox) => (
          <>
            <ChatModelPicker
              transcript={transcript}
              started={chatId !== null}
              onChooseModel={(model) => void chooseModel(model)}
              onChooseEffort={(effort) => void chooseEffort(effort)}
              onSwitchProvider={(provider, model) => void switchProvider(provider, model)}
              onClosed={focusBox}
            />
            <ChatModeControl mode={transcript.approvalMode} disabled={transcript.ended} onChoose={(mode) => void chooseMode(mode)} />
            <ChatReachChips reach={transcript.reach} editable={!transcript.ended} onChange={chooseReach} />
            {chatId === null && <ChatMemoryChoice off={transcript.memoryOff} onChange={chooseMemoryOff} />}
          </>
        )}
      />
      {renamingChat !== null && renamingChat === chatId && <RenameChatDialog entry={{ title }} onRename={renameChat} onCancel={() => setRenamingChat(null)} />}
      {rewinding && rewinding.chatId === chatId && <RewindDialog messageId={rewinding.messageId} text={rewinding.text} onClose={() => setRewinding(null)} />}
    </div>
  );
}
