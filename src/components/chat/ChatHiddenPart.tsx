import { useState, type ReactNode } from "react";
import { Button, IconSlot, InlineNote } from "@conduit/design-system";
import type { ChatMessage } from "../../lib/chatEvents";
import { openedSessionId } from "../../lib/chatSessions";
import { endSession } from "../../lib/showSession";
import { useOpenSessionsStore, type OpenSession } from "../../stores/openSessionsStore";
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

/** Sessions opened in the hidden part stay live with no card in the chat, so the marker lists them. */
function StillOpen({ sessions }: { sessions: readonly OpenSession[] }) {
  if (sessions.length === 0) return null;
  const close = (session: OpenSession) =>
    endSession(session.sessionId).catch((err) => toast.error(`${session.name} did not close`, errorText(err)));
  return (
    <div className="flex flex-col pl-6">
      <span className="text-meta text-ink-muted">Opened in this part and still open</span>
      {sessions.map((session) => (
        <div key={session.sessionId} data-cv-hidden-session={session.sessionId} className="flex h-row items-center gap-2 text-body">
          <IconSlot icon="terminal" className="shrink-0 text-ink-muted" />
          <span className="min-w-0 flex-1 truncate text-ink-secondary">{session.name}</span>
          <Button size="sm" variant="ghost" icon="close" className="-mr-2" onClick={() => void close(session)}>Close</Button>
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
    <div role="group" aria-label="Hidden part" data-cv-chat-part={part.how} className="flex flex-col gap-1">
      <InlineNote
        icon="rewind"
        action={
          <Button size="sm" variant="ghost" icon={shown ? "eyeOff" : "eye"} className="-mr-2" aria-expanded={shown} onClick={() => setShown(!shown)}>
            {shown ? "Hide it" : "Show hidden part"}
          </Button>
        }
      >
        {summary(part)}
      </InlineNote>
      <StillOpen sessions={stillOpen} />
      {shown && (
        <div data-cv-chat-hidden="" className="ml-2 flex flex-col gap-4 border-l border-line py-1 pl-3.75">
          <InlineNote
            icon="history"
            size="sm"
            action={
              onSwitchBack && (
                <Button size="sm" icon="arrowsExchange" disabled={busy} onClick={() => onSwitchBack(part.id)}>
                  Switch back to this version
                </Button>
              )
            }
          >
            Hidden part, from before the {part.how === "rewound" ? "rewind" : "switch"}. Read only.
          </InlineNote>
          {children}
        </div>
      )}
    </div>
  );
}
