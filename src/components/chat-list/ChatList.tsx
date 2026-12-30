import { Fragment, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, useSyncExternalStore, type Ref } from "react";
import { Button, EmptyState, IconSlot, ListRow, ScrollArea, SearchInput } from "@conduit/design-system";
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
import { deleteChatDialog, pinChat, renameChatDialog, setChatArchived } from "./chatActions";
import { useChatListUiStore } from "../../stores/chatListUiStore";
import { useOpenSessionsStore } from "../../stores/openSessionsStore";
import { sessionsByChat, type SessionsByChat } from "../../lib/chatSessions";
import { ChatSessionRows, OpenSessionsGroup } from "./ChatSessionRows";
import { sessionsMatching } from "./sessionSearch";
import { GroupHeading } from "./GroupHeading";
import { useSessionStore, type Session } from "../../stores/sessionStore";
import type { OpenSession } from "../../stores/openSessionsStore";
import { useNeedsYouFeed, useNeedsYouStore } from "../../stores/needsYouStore";
import { waitingChatIds } from "../../lib/needsYou";
import NeedsYouView, { ListViewTabs } from "./NeedsYouView";
import ScheduledView from "./ScheduledView";
import { listenForScheduledChanges, useScheduledChatsStore } from "../../stores/scheduledChatsStore";

/** Waits for a pause in typing before searching, and for a burst of chat events to pass before listing. */
const SEARCH_DELAY_MS = 200;
const REFRESH_DELAY_MS = 250;
const DAY_CHECK_MS = 60_000;

function showChatTab(): void {
  ensurePinnedTabs();
  focusSession(CHAT_SESSION_ID);
}

function useActions(): ChatRowActions {
  return useMemo(
    () => ({
      open: (entry) => {
        if (entry.kind === "terminal") useTerminalChatStore.getState().show(entry.id);
        else void useChatStore.getState().openChat(entry.id);
        showChatTab();
      },
      pin: pinChat,
      archive: setChatArchived,
      rename: renameChatDialog,
      remove: deleteChatDialog,
      endTerminal: (entry) => useTerminalChatStore.getState().close(entry.id),
    }),
    [],
  );
}

const NO_SESSIONS: readonly OpenSession[] = [];
const NO_TABS: readonly Session[] = [];

function Group({ group, openId, today, actions, query, sessions }: {
  group: ChatGroup;
  openId: string | null;
  today: number;
  actions: ChatRowActions;
  query: string | null;
  sessions: SessionsByChat<OpenSession>["byChat"];
}) {
  return (
    <section data-cv-chat-group={group.id} aria-label={group.label}>
      <GroupHeading title={group.label} count={group.chats.length} />
      {group.chats.map((entry) => (
        <Fragment key={entry.id}>
          <ChatRow entry={entry} open={entry.id === openId} today={today} actions={actions} query={query} />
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
  ref?: Ref<HTMLElement>;
} & Record<`aria-${string}` | `data-${string}`, string | undefined>) {
  return (
    <ListRow
      ref={ref}
      selected={selected}
      aria-expanded={open}
      onClick={onToggle}
      leading={
        <span className="flex w-chip shrink-0 items-center justify-center text-ink-muted">
          <IconSlot icon={icon} size={16} />
        </span>
      }
      meta={
        <>
          {count > 0 && <span>{count}</span>}
          <IconSlot icon={open ? "chevronDown" : "chevronRight"} size={12} />
        </>
      }
      {...rest}
    >
      {open ? <span className="text-ink">{label}</span> : label}
    </ListRow>
  );
}

/**
 * Whether the Scheduled view is open, and whether it is still on screen (it slides back down after
 * closing). Focus goes back to the Scheduled row when it closes from inside.
 */
function useScheduledView(viewId: string) {
  const open = useChatListUiStore((s) => s.showScheduled);
  const [shown, setShown] = useState(open);
  const row = useRef<HTMLElement>(null);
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

const startOfToday = () => new Date().setHours(0, 0, 0, 0);

function followClock(look: () => void): () => void {
  const timer = setInterval(look, DAY_CHECK_MS);
  return () => clearInterval(timer);
}

/** When today began. The rows say Today and Yesterday, and nothing else draws the list again when the day changes. */
const useToday = () => useSyncExternalStore(followClock, startOfToday);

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
  const today = useToday();
  const groups = groupChats(entries, today);
  const archivedCount = items.filter((i) => i.archived).length;
  const shownGroups = searching || showArchived ? groups : groups.filter((g) => g.id !== "archived");
  const openId = shownTerminal ?? openChatId;
  const openSessions = useOpenSessionsStore((s) => s.sessions);
  const listed = view === "all" ? new Set(shownGroups.flatMap((g) => g.chats.filter((c) => c.kind === "native").map((c) => c.id))) : new Set<string>();
  const sessions = sessionsByChat(openSessions, listed);
  // Only a search looks at the tabs' titles, which a busy terminal changes all the time.
  const tabs = useSessionStore((s) => (searching ? s.sessions : NO_TABS));
  const otherSessions = searching ? sessionsMatching(sessions.others, query, (id) => tabs.find((t) => t.id === id)?.title) : sessions.others;

  return (
    <div data-cv-chat-list="" className="flex min-h-0 flex-1 flex-col">
      {/* Cuts off the Scheduled view while it slides, 4px above the list, so the focus ring of New chat stays whole. */}
      <div className="relative -mt-1 flex min-h-0 flex-1 flex-col overflow-hidden pt-1">
        <div inert={scheduledView.open} aria-hidden={scheduledView.open ? true : undefined} className="flex min-h-0 flex-1 flex-col">
          <div data-cv-chat-list-head="" className="flex shrink-0 flex-col gap-2 px-3">
            <Button
              variant="neutral-strong"
              icon="compose"
              fullWidth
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
          <div hidden={view !== "all"} className={view === "all" ? "on-canvas flex min-h-0 flex-1 flex-col" : undefined}>
            <ScrollArea inset="rows">
              <OpenSessionsGroup sessions={otherSessions} />
              {shownGroups.map((group) => (
                <Group key={group.id} group={group} openId={openId} today={today} actions={actions} query={searching ? query : null} sessions={sessions.byChat} />
              ))}
              {searching && entries.length === 0 && otherSessions.length === 0 && <EmptyState compact title="No chats or sessions match" className="mt-2" />}
              {!searching && entries.length === 0 && <EmptyState compact title="No chats yet" className="mt-2" />}
            </ScrollArea>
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
      {/* On the right the list's edge, which leaves room for its scroll bar. */}
      <div className="on-canvas shrink-0 border-t border-hairline py-1 pr-2 pl-1">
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
