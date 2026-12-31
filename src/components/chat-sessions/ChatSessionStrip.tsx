import type { Session } from "../../stores/sessionStore";
import { showContextMenu } from "../../utils/contextMenu";
import { endSession, popOutSession } from "../../lib/showSession";
import { toast } from "../common/Toast";
import SessionKindIcon from "../sessions/SessionKindIcon";
import SessionStatusDot from "../sessions/SessionStatusDot";
import { IconButton, SubTab, SubTabList } from "@conduit/design-system";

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
    { id: "pop_out", label: "Pop out to its own tab", icon: "externalLink" },
    { id: "sep", label: "", type: "separator" },
    { id: "close", label: "Close session", variant: "danger", icon: "close" },
  ]);
  if (choice === "pop_out") popOutSession(session.id);
  if (choice === "close") close(session);
}

/** The chat's sessions as small tabs over the session area, with Pop out for the one shown. */
export default function ChatSessionStrip({ sessions, shown, onShow, withChat }: ChatSessionStripProps) {
  const shownSession = sessions.find((s) => s.id === shown);
  return (
    <div className="flex h-9.25 shrink-0 items-end gap-0.5 border-b border-hairline bg-sheet px-2" data-cv-chat-session-tabs="">
      <SubTabList label="Sessions of this chat" className="flex-1">
        {withChat && <SubTab selected={shown === null} onSelect={() => onShow(null)} icon="message" label="Chat" data-cv-chat-subtab="chat" />}
        {sessions.map((session) => {
          const selected = session.id === shown;
          return (
            <SubTab
              key={session.id}
              selected={selected}
              onSelect={() => onShow(session.id)}
              icon={<SessionKindIcon connectionType={session.type} size={16} />}
              label={session.title}
              after={<SessionStatusDot session={session} />}
              onClose={() => close(session)}
              closeLabel={`Close ${session.title}`}
              title={session.title}
              data-cv-chat-subtab={session.id}
              data-active={selected ? "" : undefined}
              onContextMenu={(e) => void openMenu(e, session)}
            />
          );
        })}
      </SubTabList>
      {shownSession && (
        <IconButton
          size="sm"
          icon="externalLink"
          label="Pop out to its own tab"
          data-cv-chat-pop-out={shownSession.id}
          className="mb-1.25 shrink-0"
          onClick={() => popOutSession(shownSession.id)}
        />
      )}
    </div>
  );
}
