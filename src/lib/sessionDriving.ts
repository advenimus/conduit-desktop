import { invoke } from "./electron";
import { openerLabel } from "./openSessionLabels";
import { useOpenSessionsStore, type OpenSession } from "../stores/openSessionsStore";
import { toast } from "../components/common/Toast";
import { useChatTitles } from "../stores/chatListStore";

/**
 * Who drives a session, as the main process reports it. An external agent or a chat's agent drives
 * a session it opened and the user only watches; after Take over the user drives and the agent
 * waits until Hand back.
 */
export type Driving =
  | { readonly kind: "user" }
  | { readonly kind: "agent"; readonly agent: string }
  | { readonly kind: "taken_over"; readonly agent: string };

const USER: Driving = { kind: "user" };

export function drivingOf(session: OpenSession | undefined): Driving {
  if (!session || session.openedBy.kind === "manual") return USER;
  const agent = openerLabel(session.openedBy);
  return session.takenOver ? { kind: "taken_over", agent } : { kind: "agent", agent };
}

/** The session's record; its opener's name follows the chat's current title. */
export function useOpenSession(sessionId: string): OpenSession | undefined {
  useChatTitles();
  return useOpenSessionsStore((s) => s.sessions.find((o) => o.sessionId === sessionId));
}

/** True while an agent drives the session and the user's keys and clicks must do nothing. */
export function useWatchOnly(sessionId: string): boolean {
  return useOpenSessionsStore((s) => drivingOf(s.sessions.find((o) => o.sessionId === sessionId)).kind === "agent");
}

async function ask(channel: string, sessionId: string): Promise<boolean> {
  try {
    return (await invoke<boolean>(channel, { sessionId })) === true;
  } catch (err) {
    console.error(`${channel} failed:`, err);
    return false;
  }
}

/** Gives the user the keyboard of an agent's session; the agent waits on it until Hand back. */
export async function takeOverSession(sessionId: string, name: string): Promise<boolean> {
  const ok = await ask("session_take_over", sessionId);
  if (!ok) toast.error(`Could not take over ${name}`, "It is closed, or it is not an agent's session.");
  return ok;
}

export async function handBackSession(sessionId: string, name: string): Promise<boolean> {
  const ok = await ask("session_hand_back", sessionId);
  if (!ok) toast.error(`Could not hand back ${name}`, "It is closed, or it was already handed back.");
  return ok;
}
