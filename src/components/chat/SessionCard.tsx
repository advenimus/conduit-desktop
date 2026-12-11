import { useRef } from "react";
import { Button, IconSlot, cx } from "../ui";
import { TerminalIcon } from "../../lib/icons";
import { getEntryIcon } from "../entries/entryIcons";
import { drivingOf, handBackSession, takeOverSession, useOpenSession } from "../../lib/sessionDriving";
import { openBesideChat } from "../../lib/openBesideChat";
import { sessionVaultLabel } from "../../lib/openSessionLabels";
import { useVaultStore } from "../../stores/vaultStore";
import type { OpenSession } from "../../stores/openSessionsStore";
import type { EntryType } from "../../types/entry";
import type { AgentBlock } from "../../lib/chatEvents";
import { openedSessionId } from "../../lib/chatSessions";
import SessionPreview from "./SessionPreview";

const KIND_LABELS: Readonly<Record<string, string>> = { ssh: "SSH", rdp: "RDP", vnc: "VNC", web: "Web" };
const ENTRY_KINDS: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web"]);

function railColor(connectionType: string): string {
  return ENTRY_KINDS.has(connectionType) ? `var(--c-entry-${connectionType})` : "var(--c-ink-faint)";
}

function KindIcon({ connectionType }: { connectionType: string }) {
  if (!ENTRY_KINDS.has(connectionType)) return <TerminalIcon size={16} className="shrink-0 text-ink-muted" />;
  const Icon = getEntryIcon(connectionType as EntryType);
  return <Icon size={16} className="shrink-0" style={{ color: railColor(connectionType) }} />;
}

type CardState = "agent" | "user" | "manual" | "closed";

function stateOf(session: OpenSession | undefined): CardState {
  if (!session) return "closed";
  const driving = drivingOf(session);
  if (driving.kind === "agent") return "agent";
  return driving.kind === "taken_over" ? "user" : "manual";
}

function Who({ state }: { state: CardState }) {
  if (state === "closed") return <><IconSlot icon="close" size={12} />Closed</>;
  if (state === "user") return <><IconSlot icon="keyboard" size={12} />You have control</>;
  if (state === "manual") return <>Opened by you</>;
  return (
    <>
      <span className="size-1.5 rounded-full bg-success" aria-hidden />
      <IconSlot icon="robot" size={12} />
      Agent is using it
    </>
  );
}

function Actions({ state, session }: { state: CardState; session: OpenSession }) {
  const takeOver = () => {
    openBesideChat(session);
    void takeOverSession(session.sessionId, session.name);
  };
  return (
    <>
      {state === "agent" && <Button size="sm" variant="primary" icon="keyboard" onClick={takeOver}>Take over</Button>}
      {state === "user" && <Button size="sm" icon="robot" onClick={() => void handBackSession(session.sessionId, session.name)}>Hand back</Button>}
      {state === "user" && <span className="min-w-40 flex-1 text-meta text-ink-faint">The agent waits on this session until you hand it back.</span>}
      {state === "agent" && session.openedBy.kind === "chat" && (
        <span data-cv-session-card-closes="" className="ml-auto min-w-0 text-right text-meta text-ink-faint">Closes 30 min after the agent is done</span>
      )}
    </>
  );
}

/** The small live view of a session in the chat, with who drives it and Take over or Hand back. */
export default function SessionCard({ sessionId }: { sessionId: string }) {
  const live = useOpenSession(sessionId);
  const lastSeen = useRef<OpenSession | undefined>(live);
  if (live) lastSeen.current = live;
  const shown = live ?? lastSeen.current;
  const state = stateOf(live);
  const openVaults = useVaultStore((s) => s.openVaults);
  const kind = shown?.connectionType ?? "";

  return (
    <div
      data-cv-session-card={state}
      data-cv-session-card-id={sessionId}
      className="flex overflow-hidden rounded-lg border border-card-border bg-well"
    >
      <div className="w-1 shrink-0" style={{ background: state === "user" ? "var(--c-warning)" : state === "closed" ? "var(--c-ink-disabled)" : railColor(kind) }} />
      <div className="min-w-0 flex-1">
        <div className="flex h-8 items-center gap-2 border-b border-divider px-2.5 text-label">
          <KindIcon connectionType={kind} />
          <span className="truncate font-semibold text-ink">{shown?.name ?? "Session"}</span>
          {shown && ENTRY_KINDS.has(kind) && (
            <span className="truncate text-meta text-ink-faint">
              {KIND_LABELS[kind]}{shown.vault ? ` in ${sessionVaultLabel(shown.vault, openVaults)}` : ""}
            </span>
          )}
          <span className={cx("ml-auto flex shrink-0 items-center gap-1.5 text-meta", state === "user" ? "text-warning" : "text-ink-muted")}>
            <Who state={state} />
          </span>
        </div>
        {live ? (
          <>
            <div
              role="button"
              tabIndex={0}
              aria-label="Show session"
              title="Show session"
              className="cursor-pointer"
              onClick={() => openBesideChat(live)}
              onKeyDown={(e) => {
                if (e.key !== "Enter" && e.key !== " ") return;
                e.preventDefault();
                openBesideChat(live);
              }}
            >
              <SessionPreview sessionId={sessionId} connectionType={kind} />
            </div>
            <div className="flex min-h-9 flex-wrap items-center gap-x-1.5 gap-y-0.5 border-t border-divider px-2 py-1">
              <Actions state={state} session={live} />
            </div>
          </>
        ) : (
          <p className="px-2.5 py-2 text-meta text-ink-faint">This session is closed.</p>
        )}
      </div>
    </div>
  );
}

/** The card of the session a tool call opened, shown right after that call; nothing for other calls. */
export function OpenedSessionCard({ block }: { block: Extract<AgentBlock, { kind: "tool" }> }) {
  const sessionId = openedSessionId(block);
  return sessionId ? <SessionCard sessionId={sessionId} /> : null;
}
