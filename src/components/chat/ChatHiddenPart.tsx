import { useState, type ReactNode } from "react";
import { Button, IconSlot } from "../ui";
import type { ChatMessage } from "../../lib/chatEvents";
import { openedSessionId } from "../../lib/chatSessions";
import { invoke } from "../../lib/electron";
import { openBesideChat } from "../../lib/openBesideChat";
import { useOpenSessionsStore, type OpenSession } from "../../stores/openSessionsStore";
import { useSessionStore } from "../../stores/sessionStore";
import { toast } from "../common/Toast";

type Part = Extract<ChatMessage, { role: "part" }>;

const errorText = (err: unknown) => (err instanceof Error ? err.message : String(err));

/** The sessions the hidden part's own calls opened, in order; those behind a deeper marker are not its own. */
function openedIn(part: Part): string[] {
  return part.hidden.flatMap((m) =>
    m.role === "agent" ? m.blocks.flatMap((b) => (b.kind === "tool" ? [openedSessionId(b)] : [])) : [],
  ).filter((id): id is string => id !== null);
}

function summary(part: Part): string {
  const time = new Date(part.at).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" });
  const count = part.hidden.filter((m) => m.role === "user").length;
  const what = count === 1 ? "1 message is hidden" : `${count} messages are hidden`;
  return `${part.how === "rewound" ? "Rewound" : "Switched back"} at ${time}. ${what}. What the agent did there stays done.`;
}

/** A session with a tab closes from its tab; one no tab shows (an agent's) closes in the main process. */
async function closeSession(sessionId: string): Promise<void> {
  const sessions = useSessionStore.getState();
  if (sessions.sessions.some((s) => s.id === sessionId)) await sessions.closeSession(sessionId);
  else await invoke("open_session_close", { sessionId });
}

/** Sessions opened in the hidden part stay live with no card in the chat, so the marker lists them. */
function StillOpen({ sessions }: { sessions: readonly OpenSession[] }) {
  if (sessions.length === 0) return null;
  const close = (session: OpenSession) =>
    closeSession(session.sessionId).catch((err) => toast.error(`${session.name} did not close`, errorText(err)));
  return (
    <div className="flex flex-col gap-1 border-t border-divider px-3 py-2">
      <span className="text-meta text-ink-faint">Opened in this part and still open:</span>
      {sessions.map((session) => (
        <div key={session.sessionId} data-cv-hidden-session={session.sessionId} className="flex h-7 items-center gap-1.5 text-label">
          <IconSlot icon="terminal" size={12} className="text-ink-faint" />
          <span className="min-w-0 flex-1 truncate text-ink">{session.name}</span>
          <Button size="sm" variant="ghost" icon="externalLink" onClick={() => openBesideChat(session)}>Open in tab</Button>
          <Button size="sm" variant="ghost" icon="close" onClick={() => void close(session)}>Close</Button>
        </div>
      ))}
    </div>
  );
}

interface Props {
  part: Part;
  /** The hidden messages, drawn read only. */
  children: ReactNode;
  /** Absent when the chat no longer runs here, so it cannot switch versions. */
  onSwitchBack?: (part: string) => void;
  /** A reply is in flight, so the chat cannot switch versions yet. */
  busy: boolean;
}

/** The marker where the chat was rewound: what is hidden, the hidden part on request, and the way back to it. */
export default function ChatHiddenPart({ part, children, onSwitchBack, busy }: Props) {
  const [shown, setShown] = useState(false);
  const live = useOpenSessionsStore((s) => s.sessions);
  const opened = openedIn(part);
  const stillOpen = live.filter((s) => opened.includes(s.sessionId));

  return (
    <div role="group" aria-label="Hidden part" data-cv-chat-part={part.how} className="rounded-lg border border-dashed border-card-border bg-well text-label">
      <div className="flex items-center gap-2 px-3 py-2 text-ink-muted">
        <IconSlot icon="restore" size={12} className="shrink-0 text-ink-faint" />
        <span className="min-w-0 flex-1">{summary(part)}</span>
        <Button size="sm" variant="ghost" icon={shown ? "eyeOff" : "eye"} onClick={() => setShown(!shown)}>
          {shown ? "Hide it" : "Show hidden part"}
        </Button>
      </div>
      <StillOpen sessions={stillOpen} />
      {shown && (
        <div data-cv-chat-hidden="" className="flex flex-col gap-3 border-t border-divider px-3 py-3">
          <div className="flex items-center gap-2 text-meta text-ink-faint">
            <IconSlot icon="history" size={12} />
            <span className="flex-1">Hidden part, from before the {part.how === "rewound" ? "rewind" : "switch"}. Read only.</span>
            {onSwitchBack && (
              <Button size="sm" icon="arrowsExchange" disabled={busy} onClick={() => onSwitchBack(part.id)}>
                Switch back to this version
              </Button>
            )}
          </div>
          <div className="opacity-80">{children}</div>
        </div>
      )}
    </div>
  );
}
