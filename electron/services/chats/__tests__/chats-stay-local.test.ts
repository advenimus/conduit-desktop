// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SAVING = [
  'electron/services/chats/saved-chats.ts',
  'electron/services/chats/chat-record.ts',
  'electron/services/chats/chat-recorder.ts',
  'electron/services/chats/chat-redaction.ts',
  'electron/services/chats/app-saved-chats.ts',
  'electron/services/secure-store/sealed-lines.ts',
  'electron/ipc/chats.ts',
  'electron/services/scheduled/scheduled-chats-store.ts',
  'electron/services/scheduled/scheduler.ts',
  'electron/services/scheduled/app-scheduler.ts',
  'electron/ipc/scheduled.ts',
];
/** Anything that reaches the backend or the network. */
const REACHES_OUT = /from '[^']*(backend|appwrite|cloud-sync|auth-service|realtime|node:https?|node:net|node:dgram)[^']*'|\bfetch\(|\bgetDb\(|net\.request/;

describe('saved chats stay on this computer', () => {
  it('recognises what reaches the backend or the network', () => {
    expect(REACHES_OUT.test("import { x } from '../backend/conduit-db.js';")).toBe(true);
    expect(REACHES_OUT.test("import https from 'node:https';")).toBe(true);
    expect(REACHES_OUT.test('await fetch(url)')).toBe(true);
    expect(REACHES_OUT.test("import fs from 'node:fs';")).toBe(false);
  });

  it('no part that saves or reads chats reaches the backend or the network', () => {
    const offenders = SAVING.flatMap((file) =>
      fs
        .readFileSync(path.join(ROOT, file), 'utf8')
        .split('\n')
        .filter((line) => REACHES_OUT.test(line))
        .map((line) => `${file}: ${line.trim()}`),
    );
    expect(offenders).toEqual([]);
  });
});
