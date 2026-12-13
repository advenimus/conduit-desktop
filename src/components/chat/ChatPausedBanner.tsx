import { Button, IconSlot } from "../ui";
import type { PausedChat, PausedQuestion, PausedSession, VaultPause } from "../../lib/chatPause";
import type { VaultLockCause } from "../../lib/chatEvents";
import { visibleText } from "../../../electron/services/visible-text";

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five"];
/** The banner names each waiting call in a line; its question shows the whole action when asked again. */
const ACTION_SHOWN = 120;

function count(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
}

function sessionsLine(sessions: readonly PausedSession[]): string | null {
  if (sessions.length === 0) return null;
  const names = [...new Set(sessions.flatMap((s) => (s.name === null ? [] : [s.name])))];
  const tell = "The agent will be told and can open a new one.";
  if (names.length === sessions.length) return `${names.length === 1 ? "The session" : "The sessions"} to ${listed(names)} closed. ${tell}`;
  return `${count(sessions.length)} ${sessions.length === 1 ? "session" : "sessions"} it had open closed. ${tell}`;
}

/** The waiting call as its question put it: what the agent wanted to do, and on what. */
function questionText(q: PausedQuestion): string {
  const raw = q.detail.summary ?? null;
  const summary = raw === null ? null : visibleText(raw.replace(/\s+/g, " ").trim());
  const action = summary === null ? `Use ${q.tool}` : summary.length > ACTION_SHOWN ? `${summary.slice(0, ACTION_SHOWN)}…` : summary;
  return q.detail.target ? `${action} on ${q.detail.target}` : action;
}

function questionsLine(questions: readonly PausedQuestion[]): string | null {
  if (questions.length === 0) return null;
  const waiting = questions.length === 1 ? "One approval was waiting" : `${count(questions.length)} approvals were waiting`;
  const what = listed(questions.map(questionText));
  const end = /[.?!]$/.test(what) ? "" : ".";
  return `${waiting}: ${what}${end} ${questions.length === 1 ? "It" : "They"} will be asked again.`;
}

const ELSEWHERE: Record<Exclude<VaultLockCause, "locked">, string> = {
  open_elsewhere: "was opened on another device",
  not_owner: "now belongs to another account",
  update_required: "needs a newer version of Conduit",
};

function lockLines(lock: VaultPause, sessions: readonly PausedSession[], vaultOpen: boolean): string[] {
  const name = lock.vault.name;
  const why = lock.cause === "locked" ? sessionsLine(sessions) : `${name} ${ELSEWHERE[lock.cause]}, so it locked here. Its sessions stay open.`;
  const now = vaultOpen ? `${name} is open again.` : `Unlock ${name} to carry on.`;
  return [why, now, "Nothing restarts by itself."].filter((l): l is string => l !== null);
}

interface BannerProps {
  paused: PausedChat;
  busy: boolean;
  onContinue: () => void;
  /** For a chat a vault lock paused: whether that vault is open again, and how to unlock it. */
  vaultOpen?: boolean;
  onUnlock?: () => void;
  /** Offered only where the vault can be trusted instead of unlocked. */
  onTrust?: () => void;
}

/**
 * A chat Conduit closed while it was working: what closed, what will be asked again, and Continue. A
 * chat a vault lock paused says which vault, offers Unlock while it is locked, and Continue once it is open.
 */
export default function ChatPausedBanner({ paused, busy, onContinue, vaultOpen = false, onUnlock, onTrust }: BannerProps) {
  const lock = paused.lock;
  const lines = lock
    ? lockLines(lock, paused.sessions, vaultOpen)
    : [sessionsLine(paused.sessions), questionsLine(paused.questions), "Nothing restarts by itself."].filter((l): l is string => l !== null);
  const title = !lock ? "Paused because Conduit closed" : vaultOpen ? `Paused because ${lock.vault.name} was locked` : `Paused because ${lock.vault.name} is locked`;
  return (
    <section data-cv-chat-paused="" aria-label="Paused chat" className="mx-auto mb-2.5 flex w-[calc(100%-48px)] max-w-[712px] shrink-0 flex-col gap-2 rounded-lg border border-card-border bg-well px-3.5 py-3">
      <h3 className="flex items-center gap-2 text-body font-semibold text-ink">
        <IconSlot icon={lock ? "lock" : "playerPause"} size={16} className="text-ink-muted" />
        {title}
      </h3>
      <ul className="flex list-disc flex-col gap-0.5 pl-[18px] text-label text-ink-secondary">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        {lock && !vaultOpen ? (
          <>
            <Button size="sm" variant="primary" icon="lockOpen" onClick={onUnlock}>
              Unlock {lock.vault.name}
            </Button>
            {onTrust && (
              <Button size="sm" icon="shieldCheck" onClick={onTrust}>
                Trust it instead
              </Button>
            )}
          </>
        ) : (
          <Button size="sm" variant="primary" icon="playerPlay" onClick={onContinue} disabled={busy}>
            Continue
          </Button>
        )}
        <span className="text-meta text-ink-faint">Or type a message first to change the plan.</span>
      </div>
    </section>
  );
}
