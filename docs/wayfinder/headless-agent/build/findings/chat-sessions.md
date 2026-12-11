# Sessions belong to their chat (build/chat-sessions)

Private plan note. The owner asked (2026-12-10 and 11) that the sessions a chat opens sit under that chat:
as sub-tabs inside the chat's tab, and as rows under the chat in the Chats list, not in the Vaults pane.

## Model

- **One Chat tab, its sub-tabs follow the open chat.** The app has one pinned Chat tab; the chat list
  picks which chat it shows (`chatStore` holds one shown chat, the rest parked). That tab is "the chat's
  tab": with the open chat owning sessions it splits into the chat on the left and a smaller tab strip of
  that chat's sessions on the right. Picking another chat swaps both. Several chat tabs at once would need
  `chatStore` and `ChatView` to show more than one chat, which the chat-picker work is changing now, and
  the owner's words ("a sub tab under the chat tab") fit one tab.
- **Placement lives on the session.** `Session.chatId` (sessionStore) says the session is a sub-tab of
  that chat. The layout store only places sessions with no `chatId`, so a chat's session never enters a
  pane. Pop out clears `chatId`; the layout store then adds it as a normal tab, and the window focuses it.
- **Where `chatId` comes from.** The main process names the owning chat in `session:mcp-created`
  (`chatId`, from the session record's opener). A chat-owned session with no tab event (an agent's web
  page, which waits in the hidden session host) is added from the open-sessions list by a small watcher,
  so it shows as a sub-tab too. Sessions the user opens, and those an outside agent opens, keep today's
  rules (top-level tab, added behind the open one for agents).
- **Selection per chat** lives in `chatSessionTabsStore` (like `articleTabsStore`): which session each
  chat shows, and the chat column's share of the width (saved, so it survives a restart). Nothing in the
  layout store is saved, so there are no old layouts to read; a missing or bad saved share reads as the
  default.
- **Narrow tab.** Under 760px wide the chat and its sessions cannot sit side by side, so the strip spans
  the tab with "Chat" as its first sub-tab and shows one at a time; a new session never moves the user
  off the chat there either.

## Rules kept

- An agent opening a session never moves the user: in the wide tab the chat stays; the session area
  keeps what it showed (the first session shows when there was none). In the narrow tab the chat stays.
- Native views (web, and RDP and VNC canvases) only go live for the shown sub-tab of the open chat while
  the Chat tab is the focused pane's open tab: the same `isActive` rule `PaneContent` uses. Bounds come
  from the sub-tab area's own box; the split and mode changes send `conduit:layout-changed`.
- Closing nothing ends a session except its close button: switching chats, starting a new chat, or
  closing the window's tabs leaves a chat's sessions open on their normal idle timing.

## Chats list

- Each chat with open sessions gets a caret and its sessions as indented rows (icon, name, status dot,
  close on hover). Clicking a row opens the chat with that sub-tab shown. Collapsed chats are remembered
  for the run.
- Sessions of no chat in the list sit at the top in their own groups, each shown only with sessions:
  "Opened by you", "Outside agents", "Other chats" (a chat the list does not show). It keeps
  `data-cv-open-sessions` and `data-cv-open-session`. The Vaults pane no longer lists sessions.

## Files

- `electron/ipc-server/open-session.ts`, `server.ts`: `chatId` on `session:mcp-created`.
- `src/stores/sessionStore.ts`: `Session.chatId`, `popOutSession`.
- `src/stores/layoutStore.ts`: places only sessions with no `chatId`.
- `src/stores/chatSessionTabsStore.ts`: selection, split share, the watcher for chat-owned sessions.
- `src/lib/showSession.ts`: bring any session forward (pane tab or chat sub-tab), pop out, end.
- `src/components/layout/SessionView.tsx`: one session's view, shared by panes and the chat tab.
- `src/components/chat/ChatTab.tsx`, `src/components/chat-sessions/*`: the split, strip and area.
- `src/components/chat-list/*`: nested rows and the Open sessions group; `VaultPanel.tsx` loses its list.
- Callers moved to `showSession`: `SessionCard`/`ChatHiddenPart` (via `openBesideChat`), Home's Open now.

## Risks

- Two places render session views (panes and the chat tab); both go through `SessionView`, and a session
  is in exactly one of them (`chatId` or not).
- `sessionStore.activeSessionId` follows the pane's open tab, so it is the Chat tab while a sub-tab shows;
  only auto-type reads it, and it does not type into a sub-tab.
- An agent web page shown as a sub-tab moves out of the hidden session host while shown, and back when
  hidden, through the same show and hide calls a tab uses.
