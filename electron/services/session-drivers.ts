/**
 * Who drives each open session. An agent drives a session it opened, and the user only watches:
 * their keys, clicks and paste do nothing. Take over gives the user the keyboard and holds every
 * agent off that session until Hand back. Every session the user opened stays theirs.
 */

import type { SessionRecord } from './session-record.js';

export type SessionDriver = 'agent' | 'user';

export const WATCH_ONLY_MESSAGE = 'An agent is driving this session. You can watch; take over to use it.';

type DriverRecord = Pick<SessionRecord, 'origin'>;

export interface DriverRecords {
  get(sessionId: string): DriverRecord | undefined;
  onChange(listener: () => void): void;
}

export class SessionDrivers {
  /** Taken-over sessions by id, holding the record taken over so a new session under the id is not. */
  private readonly takenOver = new Map<string, DriverRecord>();
  private readonly listeners: (() => void)[] = [];

  constructor(private readonly records: DriverRecords) {
    records.onChange(() => this.forgetEnded());
  }

  onChange(listener: () => void): void {
    this.listeners.push(listener);
  }

  driverOf(sessionId: string): SessionDriver {
    const record = this.records.get(sessionId);
    if (!record || record.origin.openedBy.kind === 'manual') return 'user';
    return this.isTakenOver(sessionId) ? 'user' : 'agent';
  }

  /** Why the user's own input may not reach the session now, or null when it may. */
  userInputRefusal(sessionId: string): string | null {
    return this.driverOf(sessionId) === 'agent' ? WATCH_ONLY_MESSAGE : null;
  }

  isTakenOver(sessionId: string): boolean {
    const taken = this.takenOver.get(sessionId);
    return taken !== undefined && taken === this.records.get(sessionId);
  }

  /** Gives the user an agent's session; false for a session that is not an agent's or not open. */
  takeOver(sessionId: string): boolean {
    const record = this.records.get(sessionId);
    if (!record || record.origin.openedBy.kind === 'manual') return false;
    if (this.isTakenOver(sessionId)) return true;
    this.takenOver.set(sessionId, record);
    this.changed();
    return true;
  }

  /** Gives a taken-over session back to its agent; false when it was not taken over. */
  handBack(sessionId: string): boolean {
    if (!this.isTakenOver(sessionId)) return false;
    this.takenOver.delete(sessionId);
    this.changed();
    return true;
  }

  private forgetEnded(): void {
    let forgot = false;
    for (const [sessionId, record] of [...this.takenOver]) {
      if (this.records.get(sessionId) === record) continue;
      this.takenOver.delete(sessionId);
      forgot = true;
    }
    if (forgot) this.changed();
  }

  private changed(): void {
    for (const listener of this.listeners) listener();
  }
}
