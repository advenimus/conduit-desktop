// The paused banner in words: why a chat paused, what closed, what will be asked again, and what
// carries it on. Pure, so the desktop's banner and the host's answers to a paired phone read the same words.

import type { PausedChat, PausedQuestion, PausedSession, VaultPause } from './chat-pause.js';
import type { VaultLockCause } from './chat-events.js';
import { visibleText } from '../visible-text.js';

const NUMBER_WORDS = ['No', 'One', 'Two', 'Three', 'Four', 'Five'];
/** The banner names each waiting call in a line; its question shows the whole action when asked again. */
const ACTION_SHOWN = 120;

export const NOTHING_RESTARTS = 'Nothing restarts by itself.';
export const TYPE_FIRST = 'Or type a message first to change the plan.';

function count(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

function listed(names: readonly string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

function sessionsLine(sessions: readonly PausedSession[]): string | null {
  if (sessions.length === 0) return null;
  const names = [...new Set(sessions.flatMap((s) => (s.name === null ? [] : [visibleText(s.name)])))];
  const tell = 'The agent will be told and can open a new one.';
  if (names.length === sessions.length) return `${names.length === 1 ? 'The session' : 'The sessions'} to ${listed(names)} closed. ${tell}`;
  return `${count(sessions.length)} ${sessions.length === 1 ? 'session' : 'sessions'} it had open closed. ${tell}`;
}

/** The waiting call as its question put it: what the agent wanted to do, and on what. */
function questionText(q: PausedQuestion): string {
  const raw = q.detail.summary ?? null;
  const summary = raw === null ? null : visibleText(raw.replace(/\s+/g, ' ').trim());
  const action = summary === null ? `Use ${q.tool}` : summary.length > ACTION_SHOWN ? `${summary.slice(0, ACTION_SHOWN)}…` : summary;
  return q.detail.target ? `${action} on ${visibleText(q.detail.target)}` : action;
}

function questionsLine(questions: readonly PausedQuestion[]): string | null {
  if (questions.length === 0) return null;
  const waiting = questions.length === 1 ? 'One approval was waiting' : `${count(questions.length)} approvals were waiting`;
  const what = listed(questions.map(questionText));
  const end = /[.?!]$/.test(what) ? '' : '.';
  return `${waiting}: ${what}${end} ${questions.length === 1 ? 'It' : 'They'} will be asked again.`;
}

const ELSEWHERE: Readonly<Record<Exclude<VaultLockCause, 'locked'>, string>> = {
  open_elsewhere: 'was opened on another device',
  not_owner: 'now belongs to another account',
  update_required: 'needs a newer version of Conduit',
};

function lockLines(lock: VaultPause, sessions: readonly PausedSession[], vaultOpen: boolean): string[] {
  const name = lock.vault.name;
  const why = lock.cause === 'locked' ? sessionsLine(sessions) : `${name} ${ELSEWHERE[lock.cause]}, so it locked here. Its sessions stay open.`;
  const now = vaultOpen ? `${name} is open again.` : `Unlock ${name} to carry on.`;
  return [why, now, NOTHING_RESTARTS].filter((l): l is string => l !== null);
}

export interface PausedWords {
  readonly title: string;
  readonly lines: readonly string[];
}

/** The banner's title and lines; `vaultOpen`: the vault a lock paused the chat for is open again. */
export function pausedWords(paused: PausedChat, vaultOpen: boolean): PausedWords {
  const lock = paused.lock;
  if (!lock) {
    return {
      title: 'Paused because Conduit closed',
      lines: [sessionsLine(paused.sessions), questionsLine(paused.questions), NOTHING_RESTARTS].filter((l): l is string => l !== null),
    };
  }
  return {
    title: vaultOpen ? `Paused because ${lock.vault.name} was locked` : `Paused because ${lock.vault.name} is locked`,
    lines: lockLines(lock, paused.sessions, vaultOpen),
  };
}
