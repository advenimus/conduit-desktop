import { useEffect, useMemo, useState } from "react";
import { Button, EmptyState, IconSlot, SearchInput, cx } from "../ui";
import { toast } from "../common/Toast";
import { useAuthStore } from "../../stores/authStore";
import { useChatListStore } from "../../stores/chatListStore";
import { parseRunningHere, selectRunningHere, useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { groupChats, type ChatGroup, type ChatListEntry } from "../../lib/chatGroups";
import { chatListEntries } from "../../lib/chatListEntries";
import { CHAT_SESSION_ID } from "../../lib/dashboardSessions";
import { ensurePinnedTabs } from "../../lib/openHome";
import { focusSession } from "../../lib/focusSession";
import ChatRow, { type ChatRowActions } from "./ChatRow";
import { DeleteChatDialog, RenameChatDialog } from "./ChatDialogs";
import { ArchiveChatDialog, DeleteChatWithSessionsDialog } from "./PutAwayDialogs";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { chatSessionCount } from "../../lib/chatSessions";
import { useNeedsYouFeed, useNeedsYouStore } from "../../stores/needsYouStore";
import { waitingChatIds } from "../../lib/needsYou";
import NeedsYouView, { ListViewTabs } from "./NeedsYouView";
import ScheduledChats from "./ScheduledChats";
import { listenForScheduledChanges, useScheduledChatsStore } from "../../stores/scheduledChatsStore";

/** Waits for a pause in typing before searching, and for a burst of chat events to pass before listing. */
const SEARCH_DELAY_MS = 200;
const REFRESH_DELAY_MS = 250;

function showChatTab(): void {
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const sessionsOf = (chatId: string) => chatSessionCount(useOpenSessionsStore.getState().sessions, chatId);

function archiveChat(entry: ChatListEntry, closeSessions?: boolean): void {
  const mark = useChatListStore.getState().mark;
  const failed = (what: string) => (err: unknown) => toast.error(`Could not ${what} the chat`, errorText(err));
  void mark(entry.id, closeSessions === undefined ? { archived: true } : { archived: true, closeSessions })
    .then(() => {
      toast.success("Chat archived", {
        message: entry.activity === "idle" ? undefined : "It stopped working.",
        actions: [{ label: "Undo", variant: "default", onClick: () => void mark(entry.id, { archived: false }).catch(failed("unarchive")) }],
      });
    })
    .catch(failed("archive"));
}

function useActions(setRenaming: (e: ChatListEntry) => void, setDeleting: (e: ChatListEntry) => void, setArchiving: (e: ChatListEntry) => void): ChatRowActions {
  return useMemo(() => {
    const mark = useChatListStore.getState().mark;
    const failed = (what: string) => (err: unknown) => toast.error(`Could not ${what} the chat`, errorText(err));
    return {
      open: (entry) => {
        if (entry.kind === "terminal") useTerminalChatStore.getState().show(entry.id);
        else void useChatStore.getState().openChat(entry.id);
        showChatTab();
      },
      pin: (entry, pinned) => void mark(entry.id, { pinned }).catch(failed(pinned ? "pin" : "unpin")),
      archive: (entry, archived) => {
        if (!archived) return void mark(entry.id, { archived }).catch(failed("unarchive"));
        if (sessionsOf(entry.id) > 0) setArchiving(entry);
        else archiveChat(entry);
      },
      rename: setRenaming,
      remove: setDeleting,
      endTerminal: (entry) => useTerminalChatStore.getState().close(entry.id),
    };
  }, [setRenaming, setDeleting, setArchiving]);
}

function Group({ group, openId, now, actions, query }: { group: ChatGroup; openId: string | null; now: number; actions: ChatRowActions; query: string | null }) {
  return (
    <section data-cv-chat-group={group.id} aria-label={group.label} className="pb-1.5">
      <h2 className="flex h-row items-center px-2 text-meta font-semibold text-ink-muted">{group.label}</h2>
      {group.chats.map((entry) => (
        <ChatRow key={entry.id} entry={entry} open={entry.id === openId} now={now} actions={actions} query={query} />
      ))}
    </section>
  );
}

/** A toggle at the foot of the list that shows or hides a group: Scheduled, Archived. */
function FootToggle({ icon, label, count, open, onToggle, ...rest }: {
  icon: "calendar" | "archive";
  label: string;
  count: number;
  open: boolean;
  onToggle: () => void;
} & Record<`data-${string}`, string>) {
  return (
    <button
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={cx("flex h-row w-full items-center gap-1.5 rounded px-2 text-body text-ink-secondary hover:bg-hover", open && "text-ink")}
      {...rest}
    >
      <IconSlot icon={icon} size={16} className="text-ink-muted" />
      <span className="flex-1 text-left">{label}</span>
      {count > 0 && <span className="tabular-nums text-meta text-ink-faint">{count}</span>}
      <IconSlot icon={open ? "chevronDown" : "chevronRight"} size={12} className="text-ink-faint" />
    </button>
  );
}

/** Keeps the list in step: on start, when the account changes, and after chats take messages or finish replies. */
function useListRefresh(): void {
  const refresh = useChatListStore((s) => s.refresh);
  const refreshScheduled = useScheduledChatsStore((s) => s.refresh);
  const userId = useAuthStore((s) => s.user?.id ?? null);
  const activity = useChatStore((s) => s.activity);
  useEffect(() => {
    void refresh();
    void refreshScheduled();
  }, [refresh, refreshScheduled, userId]);
  useEffect(() => listenForScheduledChanges(), []);
  useEffect(() => {
    if (activity === 0) return;
    const timer = setTimeout(() => void refresh(), REFRESH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [refresh, activity]);
}

function useSearchBox(): [string, (q: string) => void] {
  const [text, setText] = useState(useChatListStore.getState().query);
  const search = useChatListStore((s) => s.search);
  useEffect(() => {
    const timer = setTimeout(() => void search(text), SEARCH_DELAY_MS);
    return () => clearTimeout(timer);
  }, [search, text]);
  return [text, setText];
}

/** The chats pane: New chat, search, and the chats grouped Working now, Pinned, Today, Yesterday and Earlier, archived ones put away. */
export default function ChatList() {
  useListRefresh();
  const [text, setText] = useSearchBox();
  const items = useChatListStore((s) => s.items);
  const matches = useChatListStore((s) => s.matches);
  const snippets = useChatListStore((s) => s.snippets);
  const query = useChatListStore((s) => s.query);
  const runningHere = useChatStore(selectRunningHere);
  const openChatId = useChatStore((s) => s.chatId);
  const terminals = useTerminalChatStore((s) => s.chats);
  const shownTerminal = useTerminalChatStore((s) => s.openId);
  const [showArchived, setShowArchived] = useState(false);
  const [showScheduled, setShowScheduled] = useState(false);
  const scheduled = useScheduledChatsStore((s) => s.items);
  const [renaming, setRenaming] = useState<ChatListEntry | null>(null);
  const [deleting, setDeleting] = useState<ChatListEntry | null>(null);
  const [archiving, setArchiving] = useState<ChatListEntry | null>(null);
  const actions = useActions(setRenaming, setDeleting, setArchiving);
  const openSessions = useOpenSessionsStore((s) => s.sessions);
  useNeedsYouFeed();
  const questions = useNeedsYouStore((s) => s.questions);
  const view = useChatListStore((s) => s.view);
  const setView = useChatListStore((s) => s.setView);

  const searching = matches !== null && text.trim() !== "";
  const entries = chatListEntries(items, parseRunningHere(runningHere), terminals, searching ? { query, matches, snippets } : null, waitingChatIds(questions));
  const now = Date.now();
  const groups = groupChats(entries, now);
  const archivedCount = items.filter((i) => i.archived).length;
  const shownGroups = searching || showArchived ? groups : groups.filter((g) => g.id !== "archived");
  const openId = shownTerminal ?? openChatId;

  const rename = async (entry: ChatListEntry, name: string) => {
    setRenaming(null);
    if (name === entry.title) return;
    try {
      await useChatListStore.getState().mark(entry.id, { name });
    } catch (err) {
      toast.error("Could not rename the chat", errorText(err));
    }
  };

  const remove = async (entry: ChatListEntry, closeSessions?: boolean) => {
    setDeleting(null);
    try {
      await useChatListStore.getState().remove(entry.id, closeSessions);
      useChatStore.getState().forget(entry.id);
      toast.success("Chat deleted");
    } catch (err) {
      toast.error("Could not delete the chat", errorText(err));
    }
  };

  return (
    <div data-cv-chat-list="" className="flex min-h-0 flex-1 flex-col">
      <div data-cv-chat-list-head="" className="flex shrink-0 flex-col gap-1.5 px-3 pb-2">
        <Button
          variant="primary"
          icon="plus"
          className="w-full justify-center"
          onClick={() => {
            void useChatStore.getState().newChat();
            showChatTab();
          }}
        >
          New chat
        </Button>
        <SearchInput aria-label="Search chats" placeholder="Search chats" value={text} onChange={setText} />
        <ListViewTabs view={view} onChange={setView} count={questions.length} />
      </div>
      {view === "needs_you" && <NeedsYouView questions={questions} />}
      <div hidden={view !== "all"} className="min-h-0 flex-1 overflow-y-auto px-1">
        {shownGroups.map((group) => (
          <Group key={group.id} group={group} openId={openId} now={now} actions={actions} query={searching ? query : null} />
        ))}
        {showScheduled && !searching && <ScheduledChats items={scheduled} now={now} openRun={(chatId) => actions.open({ id: chatId, kind: "native" } as ChatListEntry)} />}
        {searching && entries.length === 0 && <p className="px-2 py-4 text-center text-label text-ink-muted">No chats match</p>}
        {!searching && entries.length === 0 && !showScheduled && (
          <EmptyState icon="message" title="No chats yet" description="Chats with an agent show up here." className="justify-center px-6" />
        )}
      </div>
      {view === "all" && !searching && (
        <div className="shrink-0 border-t border-divider p-1">
          <FootToggle
            icon="calendar"
            label="Scheduled"
            count={scheduled.length}
            open={showScheduled}
            data-cv-scheduled-toggle=""
            onToggle={() => setShowScheduled((v) => !v)}
          />
          {archivedCount > 0 && (
            <FootToggle
              icon="archive"
              label="Archived"
              count={archivedCount}
              open={showArchived}
              data-cv-chat-archived-toggle=""
              onToggle={() => setShowArchived((v) => !v)}
            />
          )}
        </div>
      )}
      {renaming && <RenameChatDialog entry={renaming} onRename={(name) => void rename(renaming, name)} onCancel={() => setRenaming(null)} />}
      {deleting && chatSessionCount(openSessions, deleting.id) > 0 && (
        <DeleteChatWithSessionsDialog
          entry={deleting}
          sessions={chatSessionCount(openSessions, deleting.id)}
          onDelete={(close) => void remove(deleting, close)}
          onCancel={() => setDeleting(null)}
        />
      )}
      {deleting && chatSessionCount(openSessions, deleting.id) === 0 && (
        <DeleteChatDialog entry={deleting} onDelete={() => void remove(deleting)} onCancel={() => setDeleting(null)} />
      )}
      {archiving && (
        <ArchiveChatDialog
          entry={archiving}
          sessions={chatSessionCount(openSessions, archiving.id)}
          onArchive={(close) => {
            setArchiving(null);
            archiveChat(archiving, close);
          }}
          onCancel={() => setArchiving(null)}
        />
      )}
    </div>
  );
}
