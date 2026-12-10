import { MessageIcon, RobotIcon, StackIcon, TerminalIcon } from "../../../lib/icons";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useSessionStore } from "../../../stores/sessionStore";
import { getEntryColor, getEntryIcon } from "../../entries/entryIcons";
import { focusSession } from "../../../lib/focusSession";
import { openerLabel, sessionVaultLabel } from "../../../lib/openSessionLabels";
import { toast } from "../../common/Toast";
import { useChatListStore } from "../../../stores/chatListStore";
import { showChat } from "../../../lib/showChat";
import type { EntryType } from "../../../types/entry";

const ENTRY_KINDS: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web", "command"]);

function SessionIcon({ connectionType }: { connectionType: string }) {
  if (!ENTRY_KINDS.has(connectionType)) return <TerminalIcon size={16} className="shrink-0 text-ink-muted" />;
  const Icon = getEntryIcon(connectionType as EntryType);
  const color = getEntryColor(connectionType as EntryType);
  return <Icon size={16} className={`shrink-0 ${color.className ?? ""}`} style={color.style} />;
}

// Only a tab gives the keyboard; an agent's session without one stays with the agent. A chat's
// session opens its chat, whose session card opens the tab.
function bringForward(session: OpenSession): void {
  if (session.openedBy.kind === "chat") return showChat(session.openedBy.chatId);
  if (focusSession(session.sessionId)) return;
  const detail = session.openedBy.kind === "external_agent"
    ? `${openerLabel(session.openedBy)} works in it without one. The agent keeps it.`
    : "It is still open, but no tab shows it.";
  toast.info(`${session.name} has no tab`, detail);
}

/** Every live session and who owns it, at the top of the Vaults panel. */
export default function OpenSessionsList() {
  const sessions = useOpenSessionsStore((s) => s.sessions);
  const openVaults = useVaultStore((s) => s.openVaults);
  const chats = useChatListStore((s) => s.items);
  const tabs = useSessionStore((s) => s.sessions);
  if (sessions.length === 0) return null;
  // A session shows under its tab's name when a tab shows it, so it has one name wherever it appears.
  const nameOf = (session: OpenSession) => tabs.find((t) => t.id === session.sessionId)?.title || session.name;
  // A chat's own name now, which may have changed since it opened the session.
  const ownerOf = (session: OpenSession) => {
    const opener = session.openedBy;
    const title = opener.kind === "chat" ? chats.find((c) => c.chatId === opener.chatId)?.title : null;
    return opener.kind === "chat" && title ? openerLabel({ ...opener, name: title }) : openerLabel(opener);
  };

  return (
    <section aria-label="Open sessions" data-cv-open-sessions="" className="mx-1 mb-1.5 border-b border-divider pb-1.5">
      <div className="flex h-row items-center gap-1.5 px-1.5 text-meta font-semibold text-ink-muted">
        <StackIcon size={12} />
        <span className="flex-1">Open sessions</span>
        <span data-cv-open-sessions-count="" className="tabular-nums">{sessions.length}</span>
      </div>
      <ul>
        {sessions.map((session) => {
          const vault = sessionVaultLabel(session.vault, openVaults);
          const name = nameOf(session);
          const owner = ownerOf(session);
          const byAgent = session.openedBy.kind === "external_agent";
          const byChat = session.openedBy.kind === "chat";
          const opened = byChat ? `Opened by the chat "${owner}"; click to open the chat` : byAgent ? `Opened by ${owner}` : "Opened by you";
          return (
            <li key={session.sessionId}>
              <button
                type="button"
                data-cv-open-session={session.sessionId}
                title={`${name} in ${vault}. ${opened}.`}
                className="flex h-row w-full items-center gap-1.5 rounded px-1.5 text-left text-body text-ink-secondary hover:bg-hover"
                onClick={() => bringForward(session)}
              >
                <SessionIcon connectionType={session.connectionType} />
                <span className="max-w-[50%] shrink-0 truncate text-ink">{name}</span>
                <span className="min-w-0 flex-1 truncate text-meta text-ink-muted">{vault}</span>
                <span className="flex min-w-0 max-w-[40%] shrink-0 items-center gap-1 text-meta text-ink-muted">
                  {byAgent && <RobotIcon size={12} className="shrink-0" />}
                  {byChat && <MessageIcon size={12} className="shrink-0" />}
                  <span className="truncate">{owner}</span>
                </span>
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
