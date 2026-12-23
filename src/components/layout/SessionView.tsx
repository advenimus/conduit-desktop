import AgentActivityView from "../agent-activity/AgentActivityView";
import { memo, type ReactNode } from "react";
import VaultKnowledgeView from "../knowledge/VaultKnowledgeView";
import DashboardSubTabs from "../knowledge/DashboardSubTabs";
import { useSessionStore, type Session } from "../../stores/sessionStore";
import {
  TerminalView,
  RdpView,
  VncView,
  WebView,
  DocumentView,
  CommandView,
  ConnectionError,
} from "../sessions";
import EntryDashboard from "../dashboard/EntryDashboard";
import FolderDashboard from "../dashboard/FolderDashboard";
import DashboardOverview from "../dashboard/DashboardOverview";
import { Spinner } from "../ui";
import { dashboardViewOf } from "../../lib/dashboardSessions";
import SessionDriverBar from "../sessions/SessionDriverBar";
import WatchOnlyGuard from "../sessions/WatchOnlyGuard";
import { useWatchOnly } from "../../lib/sessionDriving";

/** Session kinds with one bar over their tab (who drives it, or Start a chat about a manual session's asset), the user's input held while an agent drives. */
const DRIVABLE: ReadonlySet<string> = new Set(["local_shell", "ssh", "rdp", "vnc", "web"]);

/** Scrolling these moves the window's own copy of the output; the other kinds send the wheel to the remote screen. */
const TERMINALS: ReadonlySet<string> = new Set(["local_shell", "ssh"]);

function DrivenSession({ sessionId, mayScroll, children }: { sessionId: string; mayScroll: boolean; children: ReactNode }) {
  const watchOnly = useWatchOnly(sessionId);
  return (
    <div data-cv-driven-session={sessionId} className="flex h-full w-full min-w-0 flex-col">
      <SessionDriverBar sessionId={sessionId} />
      <WatchOnlyGuard watchOnly={watchOnly} mayScroll={mayScroll}>{children}</WatchOnlyGuard>
    </div>
  );
}

interface SessionViewProps {
  session: Session;
  /** The session is the open one where it lives (its pane's open tab, or its chat's shown sub-tab). */
  isPaneActive: boolean;
  /** It is also in front: its pane has focus. Native views and keyboard focus need this. */
  isActive: boolean;
}

function SessionBody({ session, isPaneActive, isActive }: SessionViewProps) {
  if (
    session.status === "connecting" &&
    session.type !== "rdp" &&
    session.type !== "document" &&
    session.type !== "command" &&
    session.type !== "dashboard"
  ) {
    return (
      <div className="flex-1 flex flex-col items-center justify-center bg-editor text-ink-muted">
        <Spinner size={24} className="mb-4" />
        <p className="text-body">
          {session.metadata?.reconnecting
            ? `Reconnecting to ${session.title}...`
            : `Connecting to ${session.title}...`}
        </p>
      </div>
    );
  }

  if (
    session.status === "disconnected" &&
    session.type !== "rdp" &&
    session.type !== "document" &&
    session.type !== "command" &&
    session.type !== "dashboard"
  ) {
    return (
      <ConnectionError
        sessionId={session.id}
        entryId={session.entryId}
        error={session.error ?? null}
        sessionType={session.type}
      />
    );
  }

  switch (session.type) {
    case "local_shell":
    case "ssh":
      return (
        <TerminalView
          sessionId={session.id}
          isActive={isActive}
          onTitleChange={(title) => {
            useSessionStore.getState().updateSessionTitle(session.id, title);
          }}
        />
      );
    case "rdp":
      return (
        <RdpView
          sessionId={session.id}
          entryId={session.entryId}
          isActive={isActive}
          width={(session.metadata?.rdpWidth as number) || 1920}
          height={(session.metadata?.rdpHeight as number) || 1080}
          rdpMode={session.metadata?.rdpMode as string | undefined}
          enableHighDpi={session.metadata?.enableHighDpi as boolean | undefined}
          enableClipboard={session.metadata?.enableClipboard as boolean | undefined}
          reconnecting={!!session.metadata?.reconnecting}
          status={session.status}
          connectionError={session.error}
          onClose={() => {
            useSessionStore.getState().closeSession(session.id);
          }}
        />
      );
    case "vnc":
      return (
        <VncView
          sessionId={session.id}
          isActive={isActive}
          status={session.status}
          connectionError={session.error}
          onClose={() => {
            useSessionStore.getState().closeSession(session.id);
          }}
        />
      );
    case "web":
      return (
        <WebView sessionId={session.id} entryId={session.entryId} isActive={isActive} />
      );
    case "document":
      return <DocumentView entryId={session.entryId!} vaultId={session.vaultId} isActive={isActive} />;
    case "command":
      return (
        <CommandView sessionId={session.id} entryId={session.entryId!} isActive={isActive} />
      );
    case "dashboard": {
      const view = dashboardViewOf(session);
      const withArticles = (homeLabel: string, body: ReactNode) => (
        <DashboardSubTabs host={session.id} homeLabel={homeLabel} visible={isPaneActive}>
          {body}
        </DashboardSubTabs>
      );
      if (view.kind === "folder") return withArticles("Folder", <FolderDashboard folderId={view.folderId} />);
      if (view.kind === "entry") return withArticles("Info", <EntryDashboard entryId={view.entryId} />);
      if (view.kind === "knowledge") return withArticles("All knowledge", <VaultKnowledgeView />);
      if (view.kind === "agent-activity") return <AgentActivityView active={isPaneActive} />;
      return <DashboardOverview active={isPaneActive} />;
    }
    default:
      return (
        <p className="text-ink-muted">Unsupported session type: {session.type}</p>
      );
  }
}

/**
 * One session's view, in a pane's tab or a chat's sub-tab. The Chat tab itself is drawn by ChatTab.
 * Memoized: the sessions of a pane and of a chat are drawn together, and one changing leaves the others.
 */
export default memo(function SessionView(props: SessionViewProps) {
  if (!DRIVABLE.has(props.session.type)) return <SessionBody {...props} />;
  return (
    <DrivenSession sessionId={props.session.id} mayScroll={TERMINALS.has(props.session.type)}>
      <SessionBody {...props} />
    </DrivenSession>
  );
});
