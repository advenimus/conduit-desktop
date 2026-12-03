import { Button, IconSlot } from "../ui";
import type { PausedChat, PausedQuestion, PausedSession } from "../../lib/chatPause";

const NUMBER_WORDS = ["No", "One", "Two", "Three", "Four", "Five"];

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
  const action = q.detail.summary ?? `Use ${q.tool}`;
  return q.detail.target ? `${action} on ${q.detail.target}` : action;
}

function questionsLine(questions: readonly PausedQuestion[]): string | null {
  if (questions.length === 0) return null;
  const waiting = questions.length === 1 ? "One approval was waiting" : `${count(questions.length)} approvals were waiting`;
  const what = listed(questions.map(questionText));
  const end = /[.?!]$/.test(what) ? "" : ".";
  return `${waiting}: ${what}${end} ${questions.length === 1 ? "It" : "They"} will be asked again.`;
}

/** A chat Conduit closed while it was working: what closed, what will be asked again, and Continue. */
export default function ChatPausedBanner({ paused, busy, onContinue }: { paused: PausedChat; busy: boolean; onContinue: () => void }) {
  const lines = [sessionsLine(paused.sessions), questionsLine(paused.questions), "Nothing restarts by itself."].filter((l): l is string => l !== null);
  return (
    <section data-cv-chat-paused="" aria-label="Paused chat" className="mx-auto mb-2.5 flex w-[calc(100%-48px)] max-w-[712px] shrink-0 flex-col gap-2 rounded-lg border border-card-border bg-well px-3.5 py-3">
      <h3 className="flex items-center gap-2 text-body font-semibold text-ink">
        <IconSlot icon="history" size={16} className="text-ink-muted" />
        Paused because Conduit closed
      </h3>
      <ul className="flex list-disc flex-col gap-0.5 pl-[18px] text-label text-ink-secondary">
        {lines.map((line) => (
          <li key={line}>{line}</li>
        ))}
      </ul>
      <div className="flex items-center gap-2">
        <Button size="sm" variant="primary" icon="playerPlay" onClick={onContinue} disabled={busy}>
          Continue
        </Button>
        <span className="text-meta text-ink-faint">Or type a message first to change the plan.</span>
      </div>
    </section>
  );
}
