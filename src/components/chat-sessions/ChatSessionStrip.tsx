import type { Session } from "../../stores/sessionStore";
import { showContextMenu } from "../../utils/contextMenu";
import { endSession, popOutSession } from "../../lib/showSession";
import { toast } from "../common/Toast";
import SessionKindIcon from "../sessions/SessionKindIcon";
import SessionStatusDot from "../sessions/SessionStatusDot";
import { IconButton, IconSlot, cx } from "../ui";

const TAB = "group flex h-7 max-w-56 shrink-0 items-center gap-1.5 rounded-t border border-b-0 px-2.5 text-label";
const tabTone = (selected: boolean) => (selected ? "border-divider bg-editor text-ink" : "border-transparent text-ink-muted hover:text-ink");

interface ChatSessionStripProps {
  sessions: readonly Session[];
  /** The shown session; null shows the chat (a narrow tab only). */
  shown: string | null;
  onShow: (sessionId: string | null) => void;
  /** A narrow tab leads with the chat itself, as one more sub-tab. */
  withChat: boolean;
}

const failed = (what: string) => (err: unknown) => toast.error(`Could not ${what} the session`, err instanceof Error ? err.message : String(err));

function close(session: Session): void {
  endSession(session.id).catch(failed("close"));
}

async function openMenu(e: React.MouseEvent, session: Session): Promise<void> {
  e.preventDefault();
  const choice = await showContextMenu(e.clientX, e.clientY, [
    { id: "pop_out", label: "Pop Out to Its Own Tab", icon: "externalLink" },
    { id: "sep", label: "", type: "separator" },
    { id: "close", label: "Close Session", variant: "danger", icon: "close" },
  ]);
  if (choice === "pop_out") popOutSession(session.id);
  if (choice === "close") close(session);
}

/** The chat's sessions as small tabs over the session area, with Pop out for the one shown. */
export default function ChatSessionStrip({ sessions, shown, onShow, withChat }: ChatSessionStripProps) {
  const shownSession = sessions.find((s) => s.id === shown);
  return (
    <div className="flex shrink-0 items-end gap-0.5 border-b border-divider bg-editor px-2 pt-1.5" data-cv-chat-session-tabs="">
      <div role="tablist" aria-label="Sessions of this chat" className="flex min-w-0 flex-1 items-end gap-0.5 overflow-x-auto">
        {withChat && (
          <button
            type="button"
            role="tab"
            aria-selected={shown === null}
            data-cv-chat-subtab="chat"
            onClick={() => onShow(null)}
            className={cx(TAB, tabTone(shown === null))}
          >
            <IconSlot icon="message" size={12} className="shrink-0" />
            Chat
          </button>
        )}
        {sessions.map((session) => {
          const selected = session.id === shown;
          return (
            <div
              key={session.id}
              role="tab"
              aria-selected={selected}
              data-cv-chat-subtab={session.id}
              data-active={selected ? "" : undefined}
              title={session.title}
              className={cx(TAB, tabTone(selected))}
              onAuxClick={(e) => e.button === 1 && close(session)}
              onContextMenu={(e) => void openMenu(e, session)}
            >
              <button type="button" className="flex min-w-0 items-center gap-1.5" onClick={() => onShow(session.id)}>
                <SessionKindIcon connectionType={session.type} size={12} />
                <span className="truncate">{session.title}</span>
                <SessionStatusDot session={session} />
              </button>
              <button
                type="button"
                aria-label={`Close ${session.title}`}
                onClick={() => close(session)}
                className="ml-0.5 flex size-4 shrink-0 items-center justify-center rounded text-ink-faint opacity-60 hover:bg-hover hover:text-ink hover:opacity-100"
              >
                <IconSlot icon="close" size={12} />
              </button>
            </div>
          );
        })}
      </div>
      {shownSession && (
        <IconButton
          size="sm"
          icon="externalLink"
          label="Pop out to its own tab"
          data-cv-chat-pop-out={shownSession.id}
          className="mb-1 shrink-0"
          onClick={() => popOutSession(shownSession.id)}
        />
      )}
    </div>
  );
}
