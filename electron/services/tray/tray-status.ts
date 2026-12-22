// What the tray shows while Conduit runs with or without a window: the questions waiting, the chats
// working, how many vaults are open, and what Quit would stop.

import type { Question } from '../approval-queue.js';
import type { ChatRef } from '../request-caller.js';
import { isNewServer } from '../chats/question-words.js';
import { askerOf, wantOf } from './question-text.js';

export interface TrayInputs {
  readonly questions: readonly Question[];
  readonly workingChats: readonly ChatRef[];
  /** Every live session, with the chat that opened it. */
  readonly sessions: readonly { readonly chatId: string | null }[];
  readonly vaults: readonly { readonly usable: boolean }[];
  /** Terminal chats with an agent task running. */
  readonly terminalChats: number;
}

/** Where a row leads: its chat, or the Needs you view for a question no chat asks. */
export type TrayOpen = { readonly kind: 'chat'; readonly chatId: string } | { readonly kind: 'needs_you' };

export interface TrayRow {
  readonly label: string;
  readonly detail: string;
  readonly open: TrayOpen;
}

export interface TrayStatus {
  readonly waiting: number;
  readonly needsYou: readonly TrayRow[];
  readonly workingNow: readonly TrayRow[];
  readonly vaults: string;
  /** What Quit stops; null when nothing runs. */
  readonly quit: string | null;
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

function needsYouRow(question: Question): TrayRow {
  const want = wantOf(question);
  const mark = isNewServer(question.detail) ? 'New server. ' : question.kind === 'always_ask' ? 'Always asks. ' : '';
  return {
    label: askerOf(question),
    detail: `${mark}${want}`,
    open: question.chat ? { kind: 'chat', chatId: question.chat.id } : { kind: 'needs_you' },
  };
}

function vaultLine(vaults: TrayInputs['vaults']): string {
  const open = vaults.filter((v) => v.usable).length;
  const locked = vaults.length - open;
  const opened = open === 0 ? 'No vaults open' : `${plural(open, 'vault', 'vaults')} open`;
  return locked > 0 ? `${opened}, ${locked} locked` : opened;
}

function quitLine(chats: number, sessions: number): string | null {
  const stops = `${plural(chats, 'running chat', 'running chats')}`;
  const closes = `${plural(sessions, 'session', 'sessions')}`;
  if (chats > 0 && sessions > 0) return `Stops ${stops} and closes ${closes}.`;
  if (chats > 0) return `Stops ${stops}.`;
  if (sessions > 0) return `Closes ${closes}.`;
  return null;
}

const sessionCount = (n: number) => (n === 0 ? 'No sessions' : plural(n, 'session', 'sessions'));

export function trayStatus(inputs: TrayInputs): TrayStatus {
  const waitingChats = new Set(inputs.questions.flatMap((q) => (q.chat ? [q.chat.id] : [])));
  const sessionsOf = (chatId: string) => inputs.sessions.filter((s) => s.chatId === chatId).length;
  return {
    waiting: inputs.questions.length,
    needsYou: inputs.questions.map(needsYouRow),
    workingNow: inputs.workingChats
      .filter((chat) => !waitingChats.has(chat.id))
      .map((chat) => ({ label: chat.name, detail: sessionCount(sessionsOf(chat.id)), open: { kind: 'chat', chatId: chat.id } })),
    vaults: vaultLine(inputs.vaults),
    quit: quitLine(inputs.workingChats.length + inputs.terminalChats, inputs.sessions.length),
  };
}
