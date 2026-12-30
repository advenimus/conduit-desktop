import { useRef } from "react";
import { Button, EntryChip, IconSlot, SessionCard as Card, StatusDot, cx, type EntryChipType } from "@conduit/design-system";
import EntryTypeChip from "../entries/EntryTypeChip";
import { drivingOf, handBackSession, takeOverSession, useOpenSession } from "../../lib/sessionDriving";
import { openBesideChat } from "../../lib/openBesideChat";
import { sessionVaultLabel } from "../../lib/openSessionLabels";
import { useEntryStore, vaultEntriesOf } from "../../stores/entryStore";
import { useVaultStore } from "../../stores/vaultStore";
import type { OpenSession } from "../../stores/openSessionsStore";
import type { AgentBlock } from "../../lib/chatEvents";
import { openedSessionId } from "../../lib/chatSessions";
import SessionPreview from "./SessionPreview";

const KIND_LABELS: Readonly<Record<string, string>> = { ssh: "SSH", rdp: "RDP", vnc: "VNC", web: "Web" };
const ENTRY_KINDS: ReadonlySet<string> = new Set(["ssh", "rdp", "vnc", "web"]);

// A chat narrower than this has no room for a drawing beside the words that say who drives the session.
const ONLY_WITH_ROOM = "@max-[330px]/chat:hidden";
const SLIM_WITHOUT_ROOM = "@max-[330px]/chat:px-1.5";

const HAND_BACK_HINT = "The agent waits on this session until you hand it back.";
const CLOSES_HINT = "Closes 30 min after the agent is done";

/** The entry's own chip, as in the tree and on Home; a session of no entry takes the drawing of its kind. */
function Chip({ session }: { session: OpenSession | undefined }) {
  const vaultId = session?.vault?.vaultId ?? null;
  const frontId = useVaultStore((s) => s.activeVaultId);
  const entry = useEntryStore((s) => (vaultId && session?.entryId ? vaultEntriesOf(s, vaultId, frontId).entries.find((e) => e.id === session.entryId) : undefined));
  if (entry) return <EntryTypeChip entry={entry} />;
  const kind = session?.connectionType ?? "";
  return <EntryChip type={ENTRY_KINDS.has(kind) ? (kind as EntryChipType) : undefined} />;
}

type CardState = "agent" | "user" | "manual" | "closed";

function stateOf(session: OpenSession | undefined): CardState {
  if (!session) return "closed";
  const driving = drivingOf(session);
  if (driving.kind === "agent") return "agent";
  return driving.kind === "taken_over" ? "user" : "manual";
}

/** Who drives the session, in words that may be cut, with what that means in the tooltip and not under the card. */
function Who({ state, closesWhenDone }: { state: Exclude<CardState, "closed">; closesWhenDone: boolean }) {
  if (state === "manual") return "Opened by you";
  const byUser = state === "user";
  const hint = byUser ? HAND_BACK_HINT : closesWhenDone ? CLOSES_HINT : undefined;
  return (
    <span title={hint} className={byUser ? "text-warning" : undefined}>
      {byUser && (
        <span className={cx("mr-1 inline-flex h-4 items-center align-top", ONLY_WITH_ROOM)}>
          <IconSlot icon="keyboard" />
        </span>
      )}
      {byUser ? "You have control" : "Agent is using it"}
    </span>
  );
}

function Action({ state, session }: { state: CardState; session: OpenSession }) {
  if (state === "agent") {
    const takeOver = () => {
      openBesideChat(session);
      void takeOverSession(session.sessionId, session.name);
    };
    return (
      <Button size="sm" className={SLIM_WITHOUT_ROOM} onClick={takeOver}>
        <IconSlot icon="keyboard" className={cx("-ml-0.5 shrink-0", ONLY_WITH_ROOM)} />
        Take over
      </Button>
    );
  }
  if (state === "user") {
    return (
      <Button size="sm" className={SLIM_WITHOUT_ROOM} title={HAND_BACK_HINT} onClick={() => void handBackSession(session.sessionId, session.name)}>
        Hand back
      </Button>
    );
  }
  return null;
}

/** Its kind and vault: "SSH in Acme Infrastructure"; null for a session of no known kind. */
function placeOf(session: OpenSession | undefined, openVaults: Parameters<typeof sessionVaultLabel>[1]): string | null {
  if (!session || !ENTRY_KINDS.has(session.connectionType)) return null;
  const kind = KIND_LABELS[session.connectionType];
  return session.vault ? `${kind} in ${sessionVaultLabel(session.vault, openVaults)}` : kind;
}

function Description({ state, closesWhenDone, place }: { state: CardState; closesWhenDone: boolean; place: string | null }) {
  return (
    // One line of a wrapping row: with less than 96px left for it the place drops under that line, out of sight, and who
    // drives the session is read whole.
    <span title={place ?? undefined} className="flex h-4 flex-wrap overflow-hidden">
      <span className="max-w-full truncate">
        {state === "closed" ? `This session is closed${place ? "" : "."}` : <Who state={state} closesWhenDone={closesWhenDone} />}
      </span>
      {place && (
        <span className="min-w-0 grow basis-24 truncate pl-1">· {place}</span>
      )}
    </span>
  );
}

/** The small live view of a session in the chat, with who drives it and Take over or Hand back. */
export default function SessionCard({ sessionId }: { sessionId: string }) {
  const live = useOpenSession(sessionId);
  const lastSeen = useRef<OpenSession | undefined>(live);
  if (live) lastSeen.current = live;
  const shown = live ?? (lastSeen.current?.sessionId === sessionId ? lastSeen.current : undefined);
  const state = stateOf(live);
  const openVaults = useVaultStore((s) => s.openVaults);
  const name = shown?.name ?? "Session";

  return (
    <div data-cv-session-card={state} data-cv-session-card-id={sessionId}>
      <Card
        layout="panel"
        name={<span title={name}>{name}</span>}
        description={<Description state={state} closesWhenDone={live?.openedBy.kind === "chat"} place={placeOf(shown, openVaults)} />}
        chip={<Chip session={shown} />}
        status={live ? <StatusDot state="connected" title="Connected" className={state === "manual" ? undefined : ONLY_WITH_ROOM} /> : null}
        control={live && state !== "manual" && <Action state={state} session={live} />}
        aria-label="Show session"
        title="Show session"
        onClick={() => live && openBesideChat(live)}
      >
        {live && <SessionPreview key={sessionId} sessionId={sessionId} connectionType={live.connectionType} />}
      </Card>
    </div>
  );
}

/** The card of the session a tool call opened, shown right after that call; nothing for other calls. */
export function OpenedSessionCard({ block }: { block: Extract<AgentBlock, { kind: "tool" }> }) {
  const sessionId = openedSessionId(block);
  return sessionId ? <SessionCard sessionId={sessionId} /> : null;
}
