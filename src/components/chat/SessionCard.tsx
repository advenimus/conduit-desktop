import { useRef } from "react";
import { Button, StatusText } from "../ui";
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

const HAND_BACK_HINT = "The agent waits on this session until you hand it back.";
const CLOSES_HINT = "Closes 30 min after the agent is done";

function KindIcon({ connectionType }: { connectionType: string }) {
  if (!ENTRY_KINDS.has(connectionType)) return <TerminalIcon size={16} className="shrink-0 text-ink-muted" />;
  const Icon = getEntryIcon(connectionType as EntryType);
  return <Icon size={16} className="shrink-0 text-ink-muted" />;
}

type CardState = "agent" | "user" | "manual" | "closed";

function stateOf(session: OpenSession | undefined): CardState {
  if (!session) return "closed";
  const driving = drivingOf(session);
  if (driving.kind === "agent") return "agent";
  return driving.kind === "taken_over" ? "user" : "manual";
}

/** Who drives the session, as one StatusText; what that means sits in its tooltip, not under the card. */
function Who({ state, closesWhenDone }: { state: CardState; closesWhenDone: boolean }) {
  if (state === "closed") return <StatusText>Closed</StatusText>;
  if (state === "user") return <StatusText tone="warning" icon="keyboard" title={HAND_BACK_HINT}>You have control</StatusText>;
  if (state === "manual") return <StatusText>Opened by you</StatusText>;
  return (
    <StatusText dot="connected" title={closesWhenDone ? CLOSES_HINT : undefined}>
      Agent is using it
    </StatusText>
  );
}

function Action({ state, session }: { state: CardState; session: OpenSession }) {
  if (state === "agent") {
    const takeOver = () => {
      openBesideChat(session);
      void takeOverSession(session.sessionId, session.name);
    };
    return <Button size="sm" icon="keyboard" onClick={takeOver}>Take over</Button>;
  }
  if (state === "user") {
    return (
      <Button size="sm" title={HAND_BACK_HINT} onClick={() => void handBackSession(session.sessionId, session.name)}>
        Hand back
      </Button>
    );
  }
  return null;
}

/** The small live view of a session in the chat, with who drives it and Take over or Hand back. */
export default function SessionCard({ sessionId }: { sessionId: string }) {
  const live = useOpenSession(sessionId);
  const lastSeen = useRef<OpenSession | undefined>(live);
  if (live) lastSeen.current = live;
  const shown = live ?? (lastSeen.current?.sessionId === sessionId ? lastSeen.current : undefined);
  const state = stateOf(live);
  const openVaults = useVaultStore((s) => s.openVaults);
  const kind = shown?.connectionType ?? "";

  return (
    <div data-cv-session-card={state} data-cv-session-card-id={sessionId} className="overflow-hidden rounded-lg border border-card-border">
      <div className="flex min-h-10 flex-wrap items-center gap-x-2 gap-y-1 px-3 py-1">
        <KindIcon connectionType={kind} />
        <span className="min-w-0 truncate text-body font-semibold text-ink">{shown?.name ?? "Session"}</span>
        {shown && ENTRY_KINDS.has(kind) && (
          <span className="min-w-0 truncate text-meta text-ink-muted">
            {KIND_LABELS[kind]}{shown.vault ? ` in ${sessionVaultLabel(shown.vault, openVaults)}` : ""}
          </span>
        )}
        <span className="ml-auto flex shrink-0 items-center gap-3">
          <Who state={state} closesWhenDone={live?.openedBy.kind === "chat"} />
          {live && <Action state={state} session={live} />}
        </span>
      </div>
      {live ? (
        <div
          role="button"
          tabIndex={0}
          aria-label="Show session"
          title="Show session"
          className="cursor-pointer bg-well"
          onClick={() => openBesideChat(live)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" && e.key !== " ") return;
            e.preventDefault();
            openBesideChat(live);
          }}
        >
          <SessionPreview key={sessionId} sessionId={sessionId} connectionType={kind} />
        </div>
      ) : (
        <p className="px-3 pb-3 text-meta text-ink-muted">This session is closed.</p>
      )}
    </div>
  );
}

/** The card of the session a tool call opened, shown right after that call; nothing for other calls. */
export function OpenedSessionCard({ block }: { block: Extract<AgentBlock, { kind: "tool" }> }) {
  const sessionId = openedSessionId(block);
  return sessionId ? <SessionCard sessionId={sessionId} /> : null;
}
