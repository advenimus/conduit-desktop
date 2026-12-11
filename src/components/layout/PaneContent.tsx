import { useSessionStore } from "../../stores/sessionStore";
import { useLayoutStore, findLeaf } from "../../stores/layoutStore";
import DashboardOverview from "../dashboard/DashboardOverview";
import SessionView from "./SessionView";
import ChatTab from "../chat/ChatTab";

interface PaneContentProps {
  paneId: string;
  isFocused: boolean;
}

export default function PaneContent({ paneId, isFocused }: PaneContentProps) {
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

  // Sessions in this pane
  if (paneSessions.length > 0) {
    return (
      <>
        {paneSessions.map((session) => {
          const isPaneActive = session.id === paneActiveSessionId;
          return (
            <div
              key={session.id}
              className="h-full w-full"
              style={{
                display: isPaneActive ? "flex" : "none",
              }}
            >
              {session.type === "chat" ? (
                <ChatTab visible={isPaneActive && isFocused} />
              ) : (
                <SessionView session={session} isPaneActive={isPaneActive} isActive={isPaneActive && isFocused} />
              )}
            </div>
          );
        })}
      </>
    );
  }

  return <DashboardOverview />;
}
