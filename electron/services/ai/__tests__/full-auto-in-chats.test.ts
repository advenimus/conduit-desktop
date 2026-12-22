// @vitest-environment node
// Whether anyone works in Full auto, when a chat or the list of scheduled chats cannot be read.
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fullAutoInChats } from '../full-auto-in-chats.js';

const SCHEDULED = {
  id: 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11',
  ownerId: 'user-2',
  name: 'Backup check',
  instructions: 'Check the backups on nas-01.',
  provider: 'claude',
  model: null,
  effort: null,
  approvalMode: 'full_auto',
  reach: { kind: 'all' },
  memoryOff: false,
  timing: { kind: 'daily', hour: 9, minute: 0 },
  paused: true,
  createdAt: 1,
  since: 1,
  lastRunChatId: null,
};

const noSaved = { some: async () => false };
const broken = async (): Promise<never> => {
  throw new Error('cannot be read');
};

describe('looking for Full auto in chats', () => {
  beforeEach(() => vi.spyOn(console, 'warn').mockImplementation(() => {}));
  afterEach(() => vi.restoreAllMocks());

  it('answers no when nothing can be read', async () => {
    expect(await fullAutoInChats({ some: broken }, { load: broken })).toBe(false);
  });

  it('goes past a damaged scheduled chat to one in Full auto', async () => {
    expect(await fullAutoInChats(noSaved, { load: async () => [{ id: 'damaged' }, SCHEDULED] })).toBe(true);
  });
});
