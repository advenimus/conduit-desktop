/**
 * What allowed the request being served, noted as it happens (a user's answer, or the approval
 * mode), and the chat that sent it, carried through every await of that request, so its action
 * record can say so.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { NotedApproval, NotedChat } from './action-record.js';

interface Notes {
  readonly approvals: NotedApproval[];
  chat: NotedChat | null;
}

const storage = new AsyncLocalStorage<Notes>();

export interface Collected<T> {
  readonly notes: readonly NotedApproval[];
  /** The chat noted while `fn` ran, read when asked: it is noted after the work starts. */
  readonly chat: () => NotedChat | null;
  readonly result: T;
}

/** Runs `fn` with its own notes; they fill as `fn`'s work goes on. */
export function collectApprovals<T>(fn: () => T): Collected<T> {
  const notes: Notes = { approvals: [], chat: null };
  return { notes: notes.approvals, chat: () => notes.chat, result: storage.run(notes, fn) };
}

/** Outside a request this does nothing. */
export function noteApproval(approval: NotedApproval): void {
  storage.getStore()?.approvals.push(approval);
}

/** Outside a request this does nothing. */
export function noteChat(chat: NotedChat): void {
  const notes = storage.getStore();
  if (notes) notes.chat = chat;
}

/** Notes into the request being served now, even when called later from elsewhere (an answer from a screen). */
export function approvalNoter(): (approval: NotedApproval) => void {
  const notes = storage.getStore();
  return (approval) => notes?.approvals.push(approval);
}

/** What allowed the request being served, noted so far; empty outside a request. */
export function notedApprovals(): readonly NotedApproval[] {
  return storage.getStore()?.approvals ?? [];
}
