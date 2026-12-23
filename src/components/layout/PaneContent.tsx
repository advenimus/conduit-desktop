import { memo } from "react";
import { useShallow } from "zustand/react/shallow";
import { useSessionStore } from "../../stores/sessionStore";
import { useLayoutStore, findLeaf } from "../../stores/layoutStore";
import DashboardOverview from "../dashboard/DashboardOverview";
import SessionView from "./SessionView";
import ChatTab from "../chat/ChatTab";

/** The chat takes nothing from the pane's sessions, so one of them changing does not draw it again. */
const PaneChatTab = memo(ChatTab);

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

  const paneSessions = useSessionStore(useShallow((s) => paneSessionIds.flatMap((id) => s.sessions.find((t) => t.id === id) ?? [])));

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
                <PaneChatTab visible={isPaneActive && isFocused} />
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
