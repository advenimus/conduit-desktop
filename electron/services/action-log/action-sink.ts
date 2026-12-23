/**
 * Where the socket server sends action records. Nothing is kept until the app installs its sink
 * at startup (the encrypted store and the team audit log).
 */

import type { ActionRecord } from './action-record.js';

type Sink = (record: ActionRecord) => void;

let sink: Sink | null = null;

export function setActionSink(next: Sink | null): void {
  sink = next;
}

export function writeAction(record: ActionRecord): void {
  sink?.(record);
}
