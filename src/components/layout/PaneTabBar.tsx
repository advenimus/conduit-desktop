import { withShortcut } from "../../lib/shortcutLabel";
import { useState, useRef, useEffect } from "react";
import {
  TerminalIcon,
  DesktopIcon,
  GlobeIcon,
  FileTextIcon,
  PlayerPlayIcon,
  InfoCircleIcon,
  HomeIcon,
  NotesIcon,
  HistoryIcon,
  MessageIcon,
  PlugIcon,
} from "@conduit/design-system/icons";
import { useSessionStore, type Session, type SessionType } from "../../stores/sessionStore";
import { useLayoutStore, findLeaf } from "../../stores/layoutStore";
import { isConnectInFlight, useEntryStore } from "../../stores/entryStore";
import { vaultEntriesOf, type VaultEntriesShape } from "../../stores/vault-entries";
import { useVaultStore } from "../../stores/vaultStore";
import { useChatTitles } from "../../stores/chatListStore";
import { useShellStore, selectLeftPane } from "../../stores/shellStore";
import WaitingCount, { useWaitingCount } from "../chat-list/WaitingCount";
import { getEntryIcon, getEntryColor } from "../entries/entryIcons";
import { useShallow } from "zustand/react/shallow";
import { showContextMenu, type PopupMenuItem } from "../../utils/contextMenu";
import { invoke } from "../../lib/electron";
import { useDragContext } from "./DragContext";
import { toast } from "../common/Toast";
import { openDashboardForEntry } from "../../lib/openDashboard";
import { bringVaultToFront } from "../../lib/vaultFront";
import { dashboardViewOf, isHomeSession, isPinnedTab } from "../../lib/dashboardSessions";
import { useOpenSessionsStore, type OpenSessionOpener } from "../../stores/openSessionsStore";
import { openerLabel } from "../../lib/openSessionLabels";
import { IconButton, TextInput, useOverflowFade } from "@conduit/design-system";
import type { EntryMeta } from "../../types/entry";
import { copyEntryPassword } from "../../lib/entryLogin";
import type { PaneEdges } from "./LayoutRenderer";
import SessionStatusDot, { hasFailed } from "../sessions/SessionStatusDot";
import { chatToMoveBackTo, moveSessionBackToChat } from "../../lib/showSession";
import { endSlide } from "./tabSlide";
import { useTabRow } from "./useTabRow";
import { titleWhenCut } from "../../lib/cutTitle";

const typeIcons: Record<SessionType, React.ReactNode> = {
  local_shell: <TerminalIcon size={16} />,
  ssh: <TerminalIcon size={16} />,
  rdp: <DesktopIcon size={16} />,
  vnc: <DesktopIcon size={16} />,
  web: <GlobeIcon size={16} />,
  document: <FileTextIcon size={16} />,
  command: <PlayerPlayIcon size={16} />,
  dashboard: <InfoCircleIcon size={16} />,
  chat: <MessageIcon size={16} />,
};

const HOME_TAB_TOOLTIP = withShortcut("Home", { key: "h", shift: true });

// Chromium reports line-based wheel deltas for some mice; a line is about one row of text.
const WHEEL_LINE_PX = 16;

interface PaneTabBarProps {
  paneId: string;
  isFocused: boolean;
  rightSlot?: React.ReactNode;
  edges?: PaneEdges;
}

const NO_EDGES: PaneEdges = { top: false, left: false, right: false };

function newTabMenuItems(): PopupMenuItem[] {
  return [
    { id: "quick_connect", label: "Quick Connect", icon: "link" },
    { id: "sep0", label: "", type: "separator" },
    { id: "shell_header", label: "Local shell", type: "header" },
    { id: "home", label: "Home directory", icon: "home" },
    { id: "sep2", label: "", type: "separator" },
    { id: "browse", label: "Browse...", icon: "folder" },
  ];
}

function tabMenuItems(session: Session | undefined, entry: EntryMeta | undefined, backToChat: boolean): PopupMenuItem[] {
  const entryId = session?.entryId;
  const items: PopupMenuItem[] = [{ id: "rename", label: "Rename", icon: "textCursor" }];
  if (entryId && session?.type !== "dashboard" && session?.type !== "document") {
    const isReconnecting = session?.metadata?.reconnecting === true;
    // While the first connect goes on there is nothing to reconnect yet; Close is what ends it.
    if (isReconnecting || !isConnectInFlight(session.id)) {
      items.push({ id: "reconnect", label: isReconnecting ? "Reconnecting..." : "Reconnect", icon: "refresh" });
    }
  }
  if (entryId && session?.type !== "dashboard") {
    items.push({ id: "view_info", label: "View info", icon: "infoCircle" });
  }
  if (session?.type === "rdp" && session?.status === "connected") {
    items.push({ id: "send_cad", label: "Send Ctrl+Alt+Delete", icon: "keyboard" });
  }
  if (entry?.username || entry?.credential_id || entryId) {
    items.push({ id: "sep1", label: "", type: "separator" });
  }
  if (entry?.username || entry?.credential_id) {
    items.push({ id: "copy_username", label: "Copy username", icon: "user" });
  }
  if (entryId) {
    items.push({ id: "copy_password", label: "Copy password", icon: "key" });
  }
  items.push({ id: "sep2", label: "", type: "separator" });
  if (backToChat) items.push({ id: "back_to_chat", label: "Move back to chat", icon: "message" });
  items.push(
    { id: "split_right", label: "Split right", icon: "splitHorizontal" },
    { id: "split_down", label: "Split down", icon: "splitVertical" },
    { id: "sep3", label: "", type: "separator" },
    { id: "close", label: "Close session", variant: "danger", icon: "close" },
  );
  return items;
}

async function copyUsername(entryId: string, vaultId: string | undefined): Promise<void> {
  const username = (await useEntryStore.getState().resolveCredential(entryId, vaultId))?.username;
  if (!username) {
    toast.error("No username available");
    return;
  }
  await navigator.clipboard.writeText(username);
  toast.success("Username copied");
}

async function openLocalShell(choice: string): Promise<void> {
  if (choice === "home") {
    await useSessionStore.getState().createLocalShell();
    return;
  }
  if (choice === "browse") {
    const folder = await invoke<string | null>("dialog_select_folder", { title: "Choose working folder" });
    if (folder) await useSessionStore.getState().createLocalShell(undefined, folder);
    return;
  }
}

/** Home, folder views, entry info and the chat are pages, not connections. */
const isConnection = (session: Session) => session.type !== "dashboard" && session.type !== "chat";
const isFailed = (session: Session) => isConnection(session) && hasFailed(session);

export default function PaneTabBar({ paneId, isFocused, rightSlot, edges = NO_EDGES }: PaneTabBarProps) {
  const paneSessionIds = useLayoutStore((s) => {
    const pane = findLeaf(s.root, paneId);
    return pane?.sessionIds ?? [];
  });
  const paneActiveSessionId = useLayoutStore((s) => {
    const pane = findLeaf(s.root, paneId);
    return pane?.activeSessionId ?? null;
  });

  const sessions = useSessionStore((s) => s.sessions);
  const paneSessions = paneSessionIds
    .map((id) => sessions.find((s) => s.id === id))
    .filter(Boolean) as typeof sessions;

  const markedIds = useOpenSessionsStore(useShallow((s) => s.sessions.filter((o) => byAgent(o.openedBy)).map((o) => o.sessionId)));

  const { startDrag, endDrag, draggedSessionId, dragSourcePaneId } = useDragContext();
  const dragFromElsewhere = draggedSessionId !== null && dragSourcePaneId !== paneId;
  const severalPanes = useLayoutStore((s) => s.root.type === "branch");
  const leftPaneShown = useShellStore((s) => selectLeftPane(s) !== null);
  const leadsWindow = edges.top && edges.left && !leftPaneShown;

  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState("");
  const renameInputRef = useRef<HTMLInputElement>(null);
  const { roomRef, trackRef, rowRef } = useTabRow(paneActiveSessionId, paneSessionIds.length, paneSessions.filter(isFailed).length);
  const tabsMask = useOverflowFade(rowRef);
  const [dragIndex, setDragIndex] = useState<number | null>(null);
  const [dropIndex, setDropIndex] = useState<number | null>(null);
  const [dropAtEnd, setDropAtEnd] = useState(false);

  useEffect(() => {
    if (renamingId && renameInputRef.current) {
      renameInputRef.current.focus();
      renameInputRef.current.select();
    }
  }, [renamingId]);

  const clearDropMark = () => {
    setDropIndex(null);
    setDropAtEnd(false);
  };

  // A tab dropped in another pane never sees its own dragend, so the drag context's end clears it too.
  useEffect(() => {
    const onDragChange = (e: Event) => {
      if ((e as CustomEvent<boolean>).detail) return;
      setDragIndex(null);
      setDropIndex(null);
      setDropAtEnd(false);
    };
    document.addEventListener("conduit:drag-change", onDragChange);
    return () => document.removeEventListener("conduit:drag-change", onDragChange);
  }, []);

  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaX !== 0 || e.deltaY === 0) return;
    const row = e.currentTarget;
    row.scrollLeft += e.deltaMode === 1 ? e.deltaY * WHEEL_LINE_PX : e.deltaY;
  };

  const handleSlideEnd = (e: React.AnimationEvent<HTMLDivElement>) => {
    const tab = (e.target as Element).closest<HTMLElement>("[data-cv-tab]");
    if (tab && e.animationName === "cv-tab-slide") endSlide(tab);
  };

  const handleNewShell = async (e: React.MouseEvent) => {
    // Focus this pane first so new session goes here
    useLayoutStore.getState().setFocusedPane(paneId);

    const rect = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const items = newTabMenuItems();
    const selected = await showContextMenu(rect.right, rect.bottom, items, { anchorRight: true });
    if (!selected) return;

    if (selected === "quick_connect") {
      document.dispatchEvent(new CustomEvent("conduit:quick-connect"));
      return;
    }

    try {
      await openLocalShell(selected);
    } catch (error) {
      console.error("Failed to create local shell:", error);
    }
  };

  const handleCloseTab = async (e: React.MouseEvent, sessionId: string) => {
    e.stopPropagation();
    await useSessionStore.getState().closeSession(sessionId);
  };

  const handleTabClick = (sessionId: string) => {
    useLayoutStore.getState().setFocusedPane(paneId);
    useLayoutStore.getState().setActiveSessionInPane(paneId, sessionId);
  };

  const runTabMenuAction = async (selected: string, session: Session) => {
    const entryId = session.entryId;
    switch (selected) {
      case "rename":
        setRenamingId(session.id);
        setRenameValue(session.title);
        break;
      case "reconnect":
        if (!session.metadata?.reconnecting) useEntryStore.getState().reconnectSession(session.id);
        break;
      case "copy_username":
        if (entryId) await copyUsername(entryId, session.vaultId ?? undefined);
        break;
      case "copy_password":
        if (entryId) await copyEntryPassword(entryId, session.vaultId ?? undefined);
        break;
      case "send_cad":
        await invoke("rdp_send_key", { sessionId: session.id, key: "Delete", modifiers: ["ctrl", "alt"] });
        break;
      case "view_info":
        if (entryId) {
          await bringVaultToFront(session.vaultId);
          openDashboardForEntry(entryId);
        }
        break;
      case "split_right":
        useLayoutStore.getState().splitPane(paneId, "horizontal", session.id);
        break;
      case "split_down":
        useLayoutStore.getState().splitPane(paneId, "vertical", session.id);
        break;
      case "back_to_chat": {
        const chatId = chatToMoveBackTo(session.id);
        if (chatId) moveSessionBackToChat(session.id, chatId);
        break;
      }
      case "close":
        useSessionStore.getState().closeSession(session.id);
        break;
    }
  };

  const handleContextMenu = async (e: React.MouseEvent, sessionId: string) => {
    e.preventDefault();
    e.stopPropagation();
    if (isPinnedTab(sessionId)) return;

    const session = sessions.find((s) => s.id === sessionId);
    const entry = session && entryOfTab(useEntryStore.getState(), useVaultStore.getState().activeVaultId, session);

    const selected = await showContextMenu(e.clientX, e.clientY, tabMenuItems(session, entry, chatToMoveBackTo(sessionId) !== null));
    if (!selected || !session) return;
    try {
      await runTabMenuAction(selected, session);
    } catch (error) {
      console.error(`[PaneTabBar] Tab menu action "${selected}" failed:`, error);
      toast.error("That action failed");
    }
  };

  const commitRename = (sessionId: string) => {
    const trimmed = renameValue.trim();
    const session = sessions.find((s) => s.id === sessionId);
    if (trimmed && session && trimmed !== session.title) {
      useSessionStore.getState().updateSessionTitle(sessionId, trimmed);
    }
    setRenamingId(null);
  };

  const handleDragStart = (e: React.DragEvent, sessionId: string, index: number) => {
    console.debug('[PaneTabBar] dragstart', { sessionId: sessionId.slice(0, 8), index });
    setDragIndex(index);
    e.dataTransfer.effectAllowed = "move";
    e.dataTransfer.setData("application/conduit-session", sessionId);
    startDrag(sessionId, paneId);
  };

  // Nothing lands before the pinned tabs: a drop on one means the slot right after them.
  const pinnedCount = paneSessions.filter((s) => isPinnedTab(s.id)).length;
  const dropSlot = (index: number) => Math.max(index, pinnedCount);

  const handleDragOver = (e: React.DragEvent, index: number) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    setDropIndex(dropSlot(index));
  };

  const handleDrop = (e: React.DragEvent, tabIndex: number) => {
    e.preventDefault();
    const index = dropSlot(tabIndex);
    console.debug('[PaneTabBar] drop', { index, dragIndex });
    const sessionId = e.dataTransfer.getData("application/conduit-session");

    if (sessionId) {
      const layoutState = useLayoutStore.getState();
      const sourcePaneSessionIds = findLeaf(layoutState.root, paneId)?.sessionIds ?? [];
      if (!sourcePaneSessionIds.includes(sessionId)) {
        // Cross-pane drop onto tab bar → move to this pane (may collapse source)
        layoutState.moveSessionToPane(sessionId, paneId);
        // Clear drag state immediately — source element may be destroyed by pane collapse
        endDrag();
      } else if (dragIndex !== null && dragIndex !== index) {
        layoutState.reorderSessionInPane(paneId, dragIndex, index);
      }
    }

    setDragIndex(null);
    clearDropMark();
  };

  const handleDragEnd = () => {
    console.debug('[PaneTabBar] dragend');
    setDragIndex(null);
    clearDropMark();
    endDrag();
  };

  // Drop on empty tab bar area (not on a specific tab)
  const handleTabBarDragOver = (e: React.DragEvent) => {
    e.preventDefault();
    e.dataTransfer.dropEffect = "move";
    // A tab from another pane lands after the last one, wherever on the strip it is let go.
    setDropAtEnd(dragFromElsewhere);
  };

  const handleTabBarDrop = (e: React.DragEvent) => {
    // Only handle if not already handled by a tab's onDrop
    if (e.defaultPrevented) return;
    e.preventDefault();
    const sessionId = e.dataTransfer.getData("application/conduit-session");
    if (!sessionId) return;

    const layoutState = useLayoutStore.getState();
    const thisPaneSessionIds = findLeaf(layoutState.root, paneId)?.sessionIds ?? [];
    if (!thisPaneSessionIds.includes(sessionId)) {
      // Cross-pane drop onto tab bar → move to this pane (collapses source if empty)
      layoutState.moveSessionToPane(sessionId, paneId);
      endDrag();
    }
    setDragIndex(null);
    clearDropMark();
  };

  return (
    <div
      data-tabbar
      data-cv-titlebar={edges.top ? "" : undefined}
      data-cv-window-lead={leadsWindow ? "" : undefined}
      data-cv-pane-behind={severalPanes && !isFocused ? "" : undefined}
      className="cv-tabstrip"
    >
      {leadsWindow && <ShowChatsButton />}

      <div
        ref={roomRef}
        className="cv-tabs-room"
        onDragOver={handleTabBarDragOver}
        onDrop={handleTabBarDrop}
        onDragLeave={clearDropMark}
      >
        <div
          ref={trackRef}
          className="cv-tabs-track"
          data-empty={paneSessions.length === 0 ? "" : undefined}
          data-drop-end={dropAtEnd ? "" : undefined}
        >
          <div
            ref={rowRef}
            className="cv-tabs"
            style={tabsMask ? { maskImage: tabsMask } : undefined}
            onWheel={handleWheel}
            onAnimationEnd={handleSlideEnd}
          >
            {paneSessions.map((session, index) => {
              const isHome = isHomeSession(session.id);
              const isPinned = isPinnedTab(session.id);
              const isChat = session.type === "chat";
              return (
                <div
                  key={session.id}
                  data-cv-tab={session.id}
                  data-cv-home-tab={isHome ? "" : undefined}
                  data-cv-chat-tab={isChat ? "" : undefined}
                  title={isHome ? HOME_TAB_TOOLTIP : undefined}
                  data-cv-marked={markedIds.includes(session.id) ? "" : undefined}
                  data-active={paneActiveSessionId === session.id ? "" : undefined}
                  data-drop-target={dragIndex !== null && dropIndex === index && dragIndex !== index ? "" : undefined}
                  data-dragging={dragIndex === index ? "" : undefined}
                  data-cv-renaming={renamingId === session.id ? "" : undefined}
                  className="cv-tab"
                  draggable={!isPinned && renamingId !== session.id}
                  onDragStart={(e) => handleDragStart(e, session.id, index)}
                  onDragOver={(e) => handleDragOver(e, index)}
                  onDragLeave={() => setDropIndex(null)}
                  onDrop={(e) => handleDrop(e, index)}
                  onDragEnd={handleDragEnd}
                  onClick={() => handleTabClick(session.id)}
                  onContextMenu={(e) => handleContextMenu(e, session.id)}
                >
                  <span className="cv-tab-fill" />
                  <TabIcon session={session} />

                  {renamingId === session.id ? (
                    <TextInput
                      ref={renameInputRef}
                      size="sm"
                      className="cv-tab-rename"
                      value={renameValue}
                      onChange={(e) => setRenameValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") commitRename(session.id);
                        if (e.key === "Escape") setRenamingId(null);
                      }}
                      onBlur={() => commitRename(session.id)}
                      onClick={(e) => e.stopPropagation()}
                    />
                  ) : (
                    <span className="cv-tab-label" onPointerEnter={titleWhenCut}><span>{session.title}</span></span>
                  )}

                  <AgentMark sessionId={session.id} />

                  {isConnection(session) && <SessionStatusDot session={session} />}
                  {isFailed(session) && <span className="cv-tab-failed"><span>Failed</span></span>}

                  {!isPinned && (
                    <IconButton
                      size="sm"
                      tone="inherit"
                      icon="close"
                      label={`Close ${session.title}`}
                      className="cv-tab-close"
                      onClick={(e) => handleCloseTab(e, session.id)}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </div>

      <div className="cv-tabstrip-slot">
        <IconButton
          icon="plus"
          label="New local shell"
          data-cv-new-tab=""
          className="mx-1"
          onClick={(e) => handleNewShell(e)}
        />
        {rightSlot}
      </div>
    </div>
  );
}

/** With no side pane on the left, the top-left tab strip brings the chat list back. */
function ShowChatsButton() {
  const toggleChats = useShellStore((s) => s.toggleChats);
  const waiting = useWaitingCount();
  return (
    <div className="cv-tabstrip-slot">
      <span className="relative mx-1 inline-flex">
        <IconButton
          icon="sidebarShow"
          label={waiting > 0 ? `Show chats (${waiting} waiting for you)` : "Show chats"}
          data-cv-show-chats=""
          onClick={toggleChats}
        />
        <WaitingCount className="pointer-events-none absolute -top-1 left-4.5" />
      </span>
    </div>
  );
}

const byAgent = (openedBy: OpenSessionOpener) => openedBy.kind !== "manual";

/** A small mark on the tab of a session an external agent or a chat opened. */
function AgentMark({ sessionId }: { sessionId: string }) {
  useChatTitles();
  const openedBy = useOpenSessionsStore((s) => s.sessions.find((o) => o.sessionId === sessionId)?.openedBy);
  if (!openedBy || !byAgent(openedBy)) return null;
  return (
    <span data-cv-agent-mark={openedBy.kind} className="flex text-ink-muted" title={`Opened by ${openerLabel(openedBy)}`}>
      {openedBy.kind === "external_agent" ? <PlugIcon size={12} /> : <MessageIcon size={12} />}
    </span>
  );
}

/** The entry a tab was opened from, in its own vault, which need not be the one in front. */
function entryOfTab(lists: VaultEntriesShape, frontId: string | null, { entryId, vaultId }: Session): EntryMeta | undefined {
  if (!entryId) return undefined;
  const own = vaultEntriesOf(lists, vaultId ?? null, frontId);
  return own.entries.find((e) => e.id === entryId) ?? own.hiddenEntries.find((e) => e.id === entryId);
}

function TabIcon({ session }: { session: Session }) {
  const frontId = useVaultStore((s) => s.activeVaultId);
  const entry = useEntryStore((s) => entryOfTab(s, frontId, session));
  const view = session.type === "dashboard" ? dashboardViewOf(session) : null;
  const folderId = view?.kind === "folder" ? view.folderId : null;
  const folder = useEntryStore((s) => (folderId ? s.folders.find((f) => f.id === folderId) : undefined));

  // An entry's info tab carries the info glyph, so it reads apart from the entry's own session tab beside it.
  if (view?.kind === "entry") {
    return <span className="flex"><InfoCircleIcon size={16} /></span>;
  }

  if (folder) {
    const Icon = getEntryIcon("folder", false, folder.icon);
    const colorResult = getEntryColor("folder", folder.color);
    return (
      <span className="flex">
        <Icon size={16} className={colorResult.className} style={colorResult.style} />
      </span>
    );
  }

  if (entry) {
    const Icon = getEntryIcon(entry.entry_type, false, entry.icon, entry.credential_type);
    const colorResult = getEntryColor(entry.entry_type, entry.color, entry.credential_type);
    return (
      <span className="flex">
        <Icon size={16} className={colorResult.className} style={colorResult.style} />
      </span>
    );
  }

  if (view?.kind === "home") {
    return <span className="flex"><HomeIcon size={16} /></span>;
  }

  if (view?.kind === "knowledge") {
    return <span className="flex"><NotesIcon size={16} /></span>;
  }

  if (view?.kind === "agent-activity") {
    return <span className="flex"><HistoryIcon size={16} /></span>;
  }

  return <span className="flex">{typeIcons[session.type]}</span>;
}
