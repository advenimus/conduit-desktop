// @vitest-environment node
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { ConduitClient } from '../../ipc-client.js';
import { startStandInApp, type StandInApp } from '../../__tests__/tool-call-fixtures.js';
import { entryList } from '../entry.js';

let app: StandInApp;
beforeAll(async () => { app = await startStandInApp(); });
afterAll(async () => { await app.close(); });

async function folderSent(args: { folder_id?: string }): Promise<unknown> {
  app.take();
  await entryList(await ConduitClient.connect(), args);
  return app.take().find((r) => r.type === 'EntryList')?.payload.folder_id;
}

describe('entry_list folder_id', () => {
  it('asks the app for the root when given empty text, as the tool says', async () => {
    expect(await folderSent({ folder_id: '' })).toBe('');
  });

  it('asks for one folder by its id, and for every entry when left out', async () => {
    expect(await folderSent({ folder_id: 'f1' })).toBe('f1');
    expect(await folderSent({})).toBeNull();
  });
});
