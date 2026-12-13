import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type Ref } from "react";
import { Button, EmptyState, IconSlot, SearchInput, cx } from "../ui";
import { toast } from "../common/Toast";
import { useAuthStore } from "../../stores/authStore";
import { listenForChatListChanges, useChatListStore } from "../../stores/chatListStore";
import { parseRunningHere, selectRunningHere, useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { groupChats, type ChatGroup, type ChatListEntry } from "../../lib/chatGroups";
import { chatListEntries } from "../../lib/chatListEntries";
import { CHAT_SESSION_ID } from "../../lib/dashboardSessions";
import { ensurePinnedTabs } from "../../lib/openHome";
import { focusSession } from "../../lib/focusSession";
import ChatRow, { type ChatRowActions } from "./ChatRow";
import { archiveChat } from "./chatActions";
import { useChatListUiStore } from "../../stores/chatListUiStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { chatSessionCount, sessionsByChat, type SessionsByChat } from "../../lib/chatSessions";
import { ChatSessionRows, OpenSessionsGroup } from "./ChatSessionRows";
import type { OpenSession } from "../../stores/openSessionsStore";
import { useNeedsYouFeed, useNeedsYouStore } from "../../stores/needsYouStore";
import { waitingChatIds } from "../../lib/needsYou";
import NeedsYouView, { ListViewTabs } from "./NeedsYouView";
import ScheduledView from "./ScheduledView";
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

function useActions(): ChatRowActions {
  return useMemo(() => {
    const openDialog = useChatListUiStore.getState().open;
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
        if (sessionsOf(entry.id) > 0) openDialog({ kind: "archive", entry });
        else archiveChat(entry);
      },
      rename: (entry) => openDialog({ kind: "rename", entry }),
      remove: (entry) => openDialog({ kind: "delete", entry }),
      endTerminal: (entry) => useTerminalChatStore.getState().close(entry.id),
    };
  }, []);
}

const NO_SESSIONS: readonly OpenSession[] = [];

function Group({ group, openId, now, actions, query, sessions }: {
  group: ChatGroup;
  openId: string | null;
  now: number;
  actions: ChatRowActions;
  query: string | null;
  sessions: SessionsByChat<OpenSession>["byChat"];
}) {
  return (
    <section data-cv-chat-group={group.id} aria-label={group.label} className="pb-1.5">
      <h2 className="flex h-row items-center px-2 text-meta font-semibold text-ink-muted">{group.label}</h2>
      {group.chats.map((entry) => (
        <Fragment key={entry.id}>
          <ChatRow entry={entry} open={entry.id === openId} now={now} actions={actions} query={query} />
          <ChatSessionRows chatId={entry.id} sessions={sessions.get(entry.id) ?? NO_SESSIONS} />
        </Fragment>
      ))}
    </section>
  );
}

/** A toggle at the foot of the list: Scheduled opens its view over the list, Archived shows its group. */
function FootToggle({ icon, label, count, open, selected = false, onToggle, ref, ...rest }: {
  icon: "calendar" | "archive";
  label: string;
  count: number;
  open: boolean;
  /** Shown as the place the user is in: the Scheduled view is open. */
  selected?: boolean;
  onToggle: () => void;
  ref?: Ref<HTMLButtonElement>;
} & Record<`aria-${string}` | `data-${string}`, string | undefined>) {
  return (
    <button
      ref={ref}
      type="button"
      aria-expanded={open}
      onClick={onToggle}
      className={cx("flex h-row w-full items-center gap-1.5 rounded px-2 text-body", selected ? "bg-selected text-ink" : "text-ink-secondary hover:bg-hover", open && "text-ink")}
      {...(selected ? { "data-selected": "" } : {})}
      {...rest}
    >
      <IconSlot icon={icon} size={16} className="text-ink-muted" />
      <span className="flex-1 text-left">{label}</span>
      {count > 0 && <span className="tabular-nums text-meta text-ink-faint">{count}</span>}
      <IconSlot icon={open ? "chevronDown" : "chevronRight"} size={12} className="text-ink-faint" />
    </button>
  );
}

/**
 * Whether the Scheduled view is open, and whether it is still on screen (it slides back down after
 * closing). Focus goes back to the Scheduled row when it closes from inside.
 */
function useScheduledView(viewId: string) {
  const open = useChatListUiStore((s) => s.showScheduled);
  const [shown, setShown] = useState(open);
  const row = useRef<HTMLButtonElement>(null);
  const wasOpen = useRef(open);
  if (open && !shown) setShown(true);
  useLayoutEffect(() => {
    if (wasOpen.current && !open) {
      const active = document.activeElement;
      if (active === document.body || document.getElementById(viewId)?.contains(active)) row.current?.focus();
    }
    wasOpen.current = open;
  }, [open, viewId]);
  return { open, shown, row, exited: () => setShown(false) };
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
  useEffect(() => listenForChatListChanges(), []);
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
  const showArchived = useChatListUiStore((s) => s.showArchived);
  const toggleArchived = useChatListUiStore((s) => s.toggleArchived);
  const toggleScheduled = useChatListUiStore((s) => s.toggleScheduled);
  const scheduled = useScheduledChatsStore((s) => s.items);
  const actions = useActions();
  useNeedsYouFeed();
  const questions = useNeedsYouStore((s) => s.questions);
  const view = useChatListStore((s) => s.view);
  const setView = useChatListStore((s) => s.setView);
  const viewId = useId();
  const scheduledView = useScheduledView(viewId);

  const searching = matches !== null && text.trim() !== "";
  const entries = chatListEntries(items, parseRunningHere(runningHere), terminals, searching ? { query, matches, snippets } : null, waitingChatIds(questions), new Map(scheduled.map((s) => [s.id, s.name])));
  const now = Date.now();
  const groups = groupChats(entries, now);
  const archivedCount = items.filter((i) => i.archived).length;
  const shownGroups = searching || showArchived ? groups : groups.filter((g) => g.id !== "archived");
  const openId = shownTerminal ?? openChatId;
  const openSessions = useOpenSessionsStore((s) => s.sessions);
  const listed = view === "all" ? new Set(shownGroups.flatMap((g) => g.chats.filter((c) => c.kind === "native").map((c) => c.id))) : new Set<string>();
  const sessions = sessionsByChat(openSessions, listed);

  return (
    <div data-cv-chat-list="" className="flex min-h-0 flex-1 flex-col">
      <div className="relative flex min-h-0 flex-1 flex-col overflow-hidden">
        <div inert={scheduledView.open} aria-hidden={scheduledView.open ? true : undefined} className="flex min-h-0 flex-1 flex-col">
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
            <OpenSessionsGroup sessions={sessions.others} />
            {shownGroups.map((group) => (
              <Group key={group.id} group={group} openId={openId} now={now} actions={actions} query={searching ? query : null} sessions={sessions.byChat} />
            ))}
            {searching && entries.length === 0 && <p className="px-2 py-4 text-center text-label text-ink-muted">No chats match</p>}
            {!searching && entries.length === 0 && (
              <EmptyState icon="message" title="No chats yet" description="Chats with an agent show up here." className="justify-center px-6" />
            )}
          </div>
        </div>
        {scheduledView.shown && (
          <ScheduledView
            id={viewId}
            open={scheduledView.open}
            onClose={toggleScheduled}
            onExited={scheduledView.exited}
            openRun={(chatId) => actions.open({ id: chatId, kind: "native" } as ChatListEntry)}
          />
        )}
      </div>
      <div className="shrink-0 border-t border-divider p-1">
        <FootToggle
          ref={scheduledView.row}
          icon="calendar"
          label="Scheduled"
          count={scheduled.length}
          open={scheduledView.open}
          selected={scheduledView.open}
          aria-controls={scheduledView.shown ? viewId : undefined}
          data-cv-scheduled-toggle=""
          onToggle={toggleScheduled}
        />
        {view === "all" && !searching && !scheduledView.open && archivedCount > 0 && (
          <FootToggle icon="archive" label="Archived" count={archivedCount} open={showArchived} data-cv-chat-archived-toggle="" onToggle={toggleArchived} />
        )}
      </div>
    </div>
  );
}
