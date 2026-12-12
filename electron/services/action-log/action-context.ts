/**
 * What allowed the request being served, noted as it happens (a user's answer, or the approval
 * mode) and carried through every await of that request, so its action record can say so.
 */

import { AsyncLocalStorage } from 'node:async_hooks';
import type { NotedApproval } from './action-record.js';

const storage = new AsyncLocalStorage<NotedApproval[]>();

/** Runs `fn` with its own list of notes; the list fills as `fn`'s work goes on. */
export function collectApprovals<T>(fn: () => T): { readonly notes: readonly NotedApproval[]; readonly result: T } {
  const notes: NotedApproval[] = [];
  return { notes, result: storage.run(notes, fn) };
}

/** Outside a request this does nothing. */
export function noteApproval(approval: NotedApproval): void {
  storage.getStore()?.push(approval);
}

/** Notes into the request being served now, even when called later from elsewhere (an answer from a screen). */
export function approvalNoter(): (approval: NotedApproval) => void {
  const notes = storage.getStore();
  return (approval) => notes?.push(approval);
}

/** What allowed the request being served, noted so far; empty outside a request. */
export function notedApprovals(): readonly NotedApproval[] {
  return storage.getStore() ?? [];
}
