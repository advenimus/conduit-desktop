import { memo } from "react";
import { EntryChip, IconButton, IconSlot, ListRow, type EntryChipType } from "@conduit/design-system";
import { useSessionStore } from "../../stores/sessionStore";
import { useChatStore } from "../../stores/chatStore";
import { useTerminalChatStore } from "../../stores/terminalChatStore";
import { useVaultStore } from "../../stores/vaultStore";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { useChatSessionTabsStore, shownChatSession, chatSessionsOf } from "../../stores/chatSessionTabsStore";
import type { OpenSession } from "../../stores/openSessionsStore";
import { useChatTitles } from "../../stores/chatListStore";
import { endSession, showSession } from "../../lib/showSession";
import { showChat } from "../../lib/showChat";
import { openerLabel, sessionVaultLabel } from "../../lib/openSessionLabels";
import { toast } from "../common/Toast";
import EntryTypeChip from "../entries/EntryTypeChip";
import SessionStatusDot from "../sessions/SessionStatusDot";
import { sameRow } from "./sameRow";
import { GroupHeading } from "./GroupHeading";

const CONNECTED = { status: "connected" as const };

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

const CHIP_KINDS: ReadonlySet<string> = new Set<EntryChipType>(["ssh", "rdp", "vnc", "web", "command"]);

/** The chip of the session's entry, as in the vault tree; a session of no entry takes the drawing of its kind. */
function SessionChip({ session, kind }: { session: OpenSession; kind: string }) {
  const vaultId = session.vault?.vaultId ?? null;
  const frontId = useVaultStore((s) => s.activeVaultId);
  const entry = useEntryStore((s) => (vaultId && session.entryId ? vaultEntriesOf(s, vaultId, frontId).entries.find((e) => e.id === session.entryId) : undefined));
  if (entry) return <EntryTypeChip entry={entry} size="sm" />;
  return <EntryChip type={CHIP_KINDS.has(kind) ? (kind as EntryChipType) : undefined} size="sm" />;
}

// A tab or sub-tab gives the keyboard; an agent's session the window has no view of stays with the agent.
function bringForward(session: OpenSession, name: string): void {
  if (showSession(session.sessionId)) return;
  if (session.openedBy.kind === "chat") return showChat(session.openedBy.chatId);
  const detail = session.openedBy.kind === "external_agent"
    ? `${openerLabel(session.openedBy)} works in it without one. The agent keeps it.`
    : "It is still open, but no tab shows it.";
  toast.info(`${name} has no tab`, detail);
}

interface SessionRowProps {
  session: OpenSession;
  /** Words after the name: who owns it, for a session not under its chat. */
  owner?: React.ReactNode;
  selected?: boolean;
  nested?: boolean;
}

/** One open session: its kind, name and state; a click brings it forward, the close button ends it. */
function SessionRow({ session, owner, selected = false, nested = false }: SessionRowProps) {
  const view = useSessionStore((s) => s.sessions.find((t) => t.id === session.sessionId));
  const openVaults = useVaultStore((s) => s.openVaults);
  // A session goes by its tab's name when a tab shows it, so it has one name wherever it appears.
  const name = view?.title || session.name;
  const vault = sessionVaultLabel(session.vault, openVaults);
  const end = () => endSession(session.sessionId).catch((err) => toast.error(`${name} did not close`, errorText(err)));
  return (
    <ListRow
      selected={selected}
      leading={<SessionChip session={session} kind={session.connectionType} />}
      meta={
        <>
          {owner}
          <SessionStatusDot session={view ?? CONNECTED} />
        </>
      }
      trailing={<IconButton size="sm" icon="close" label={`Close ${name}`} data-cv-open-session-close={session.sessionId} onClick={end} />}
      trailingOverlay
      onClick={() => bringForward(session, name)}
      data-cv-open-session={session.sessionId}
      title={`${name} in ${vault}`}
      nested={nested}
    >
      {name}
    </ListRow>
  );
}

interface ChatSessionRowsProps {
  chatId: string;
  sessions: readonly OpenSession[];
}

/** The sessions a chat opened, folded under the chat's row; a click shows one in the chat's tab. A chat with none watches no store. */
export const ChatSessionRows = memo(function ChatSessionRows(props: ChatSessionRowsProps) {
  return props.sessions.length === 0 ? null : <SessionsOfChat {...props} />;
}, sameRow);

function SessionsOfChat({ chatId, sessions }: ChatSessionRowsProps) {
  const collapsed = useChatSessionTabsStore((s) => s.collapsed.has(chatId));
  const toggle = useChatSessionTabsStore((s) => s.toggleCollapsed);
  const chosen = useChatSessionTabsStore((s) => s.shownByChat[chatId]);
  const chatOpen = useChatStore((s) => s.chatId === chatId);
  const terminalShown = useTerminalChatStore((s) => s.openId !== null);
  const wide = useChatSessionTabsStore((s) => s.wide);
  const shown = useSessionStore((s) => (chatOpen && !terminalShown ? shownChatSession(chatSessionsOf(s.sessions, chatId), chosen, wide) : null));
  const count = sessions.length === 1 ? "1 open session" : `${sessions.length} open sessions`;
  return (
    <div data-cv-chat-sessions-of={chatId} role="group" aria-label="Open sessions of this chat" className="relative isolate">
      {/* The vault tree's thin line, under the middle of the chat's drawing. */}
      {!collapsed && <span aria-hidden="true" data-indent-guide="" className="pointer-events-none absolute inset-y-0 left-4.75 z-10 border-l border-line" />}
      <ListRow
        aria-expanded={!collapsed}
        data-cv-chat-sessions-toggle={chatId}
        onClick={() => toggle(chatId)}
        leading={
          <span className="flex h-4 w-chip shrink-0 items-center justify-center text-ink-muted">
            <IconSlot icon={collapsed ? "chevronRight" : "chevronDown"} size={12} />
          </span>
        }
        nested
      >
        <span className="text-meta text-ink-muted">{count}</span>
      </ListRow>
      {!collapsed && sessions.map((session) => (
        <SessionRow key={session.sessionId} session={session} nested selected={session.sessionId === shown} />
      ))}
    </div>
  );
}

/** The agent's self-declared name, or the chat's name for a chat the list does not show. */
function Owner({ session }: { session: OpenSession }) {
  useChatTitles();
  const opener = session.openedBy;
  if (opener.kind === "manual") return null;
  return (
    <span className="flex min-w-0 max-w-28 items-center gap-1 truncate">
      <IconSlot icon={opener.kind === "external_agent" ? "plug" : "message"} className="shrink-0" />
      <span className="truncate normal-nums">{openerLabel(opener)}</span>
    </span>
  );
}

type GroupKind = "you" | "outside" | "chats";

const GROUPS: ReadonlyArray<{ kind: GroupKind; label: string }> = [
  { kind: "you", label: "Opened by you" },
  { kind: "outside", label: "External agents" },
  { kind: "chats", label: "Other chats" },
];

function groupOf(session: OpenSession): GroupKind {
  if (session.openedBy.kind === "manual") return "you";
  return session.openedBy.kind === "external_agent" ? "outside" : "chats";
}

/**
 * Sessions that belong to no chat in the list, at the top of the Chats list, in their own groups:
 * the user's, outside agents', and those of a chat the list does not show. Each shows only with sessions.
 */
export const OpenSessionsGroup = memo(function OpenSessionsGroup({ sessions }: { sessions: readonly OpenSession[] }) {
  if (sessions.length === 0) return null;
  return (
    <div data-cv-open-sessions="">
      {GROUPS.map(({ kind, label }) => {
        const members = sessions.filter((s) => groupOf(s) === kind);
        if (members.length === 0) return null;
        return (
          <section key={kind} aria-label={label} data-cv-open-sessions-group={kind}>
            <GroupHeading title={label} count={members.length} data-cv-open-sessions-count="" />
            {members.map((session) => (
              <SessionRow key={session.sessionId} session={session} owner={<Owner session={session} />} />
            ))}
          </section>
        );
      })}
    </div>
  );
}, sameRow);
