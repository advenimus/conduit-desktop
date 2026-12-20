// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chatNamer, type ChatNamerDeps, type NamingRequest } from '../chat-namer.js';
import { createSavedChats } from '../saved-chats.js';
import { WITHHELD } from '../chat-redaction.js';
import { NamingStopped } from '../chat-naming-run.js';
import type { ChatEvent } from '../chat-events.js';
import { fakeSecureStore } from '../../secure-store/__tests__/fake-secure-store.js';

const CHAT = '0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10';
const OWNER = 'user-1';
const first: ChatEvent = { type: 'user_message', text: 'Why did the nightly backup on db-01 fail?' };

interface Harness {
  deps: ChatNamerDeps;
  asked: NamingRequest[];
  saved: Array<[string, string]>;
  named: string[];
  on: boolean;
}

function harness(reply: string | null | Error = 'Backup failure on db-01'): Harness {
  const h: Harness = {
    asked: [],
    saved: [],
    named: [],
    on: true,
    deps: {
      on: () => h.on,
      ask: async (request) => {
        h.asked.push(request);
        if (reply instanceof Error) throw reply;
        return reply;
      },
      scrub: (title) => title.replace('hunter2', '[secret]'),
      save: async (chatId, title) => {
        h.saved.push([chatId, title]);
        return true;
      },
      named: (chatId) => h.named.push(chatId),
    },
  };
  return h;
}

beforeEach(() => {
  vi.spyOn(console, 'warn').mockImplementation(() => {});
  vi.spyOn(console, 'info').mockImplementation(() => {});
});

afterEach(() => vi.restoreAllMocks());

describe('naming a chat after its first message', () => {
  it("asks the chat's provider with the first message as saved, then names the chat and tells the list", async () => {
    const h = harness('"Backup failure on db-01."');
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.asked).toEqual([{ provider: 'claude', text: first.type === 'user_message' && first.text, model: null, choices: [] }]);
    expect(h.saved).toEqual([[CHAT, 'Backup failure on db-01']]);
    expect(h.named).toEqual([CHAT]);
  });

  it('names a chat once, on its first message only', async () => {
    const h = harness();
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    namer.saved(CHAT, { type: 'user_message', text: 'And db-02?' });
    await namer.idle();
    expect(h.asked).toHaveLength(1);
  });

  it('never names a chat it did not start, such as a saved chat that continues after a restart', async () => {
    const h = harness();
    const namer = chatNamer(h.deps);
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.asked).toEqual([]);
  });

  it('leaves a run of a scheduled chat with its name', async () => {
    const h = harness();
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'codex');
    namer.saved(CHAT, { type: 'scheduled_run', schedule_id: 'sched-1', due: 1 });
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.asked).toEqual([]);
  });

  it('makes no call at all while the setting is off', async () => {
    const h = harness();
    h.on = false;
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.asked).toEqual([]);
    expect(h.saved).toEqual([]);
  });

  it('keeps the first-message title when the setting is turned off while the name is made', async () => {
    const h = harness();
    const ask = h.deps.ask;
    h.deps.ask = async (request) => {
      const reply = await ask(request);
      h.on = false;
      return reply;
    };
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.saved).toEqual([]);
  });

  it('keeps the first-message title, quietly, when the provider run fails', async () => {
    const h = harness(new Error('it ran past 30000 ms'));
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'codex');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.saved).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith('[chats] could not name a chat; it keeps its first-message title', { provider: 'codex', name: 'Error' });
  });

  it('keeps the first-message title, and says why, when the naming run tried to use a tool and was stopped', async () => {
    const h = harness(new NamingStopped('Codex made a custom_tool_call'));
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'codex');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.saved).toEqual([]);
    expect(h.named).toEqual([]);
    expect(console.warn).toHaveBeenCalledWith('[chats] a naming run tried to use a tool, so it was stopped; the chat keeps its first-message title', { provider: 'codex', why: 'Codex made a custom_tool_call' });
  });

  it('keeps the first-message title when the reply is no title', async () => {
    for (const reply of [null, '', "I'm sorry, I can't help with that."]) {
      const h = harness(reply);
      const namer = chatNamer(h.deps);
      namer.started(CHAT, 'claude');
      namer.saved(CHAT, first);
      await namer.idle();
      expect(h.saved).toEqual([]);
    }
  });

  it('scrubs the title as a name the user types is, and drops one that cannot be checked', async () => {
    const h = harness('Rotate hunter2 on db-01');
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.saved).toEqual([[CHAT, 'Rotate [secret] on db-01']]);

    const unchecked = harness();
    unchecked.deps.scrub = () => WITHHELD;
    const other = chatNamer(unchecked.deps);
    other.started(CHAT, 'claude');
    other.saved(CHAT, first);
    await other.idle();
    expect(unchecked.saved).toEqual([]);
  });

  it('sends no message that could not be checked for secrets', async () => {
    const h = harness();
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, { type: 'user_message', text: WITHHELD });
    await namer.idle();
    expect(h.asked).toEqual([]);
  });

  it('does not name a chat closed before its first message', async () => {
    const h = harness();
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.ended(CHAT);
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.asked).toEqual([]);
  });

  it('tells the provider the model the chat runs on and the models it offers', async () => {
    const h = harness();
    const namer = chatNamer(h.deps);
    const choices = [{ value: 'gpt-6-luna', label: 'gpt-6-luna' }];
    namer.started(CHAT, 'codex');
    namer.saved(CHAT, { type: 'conversation', id: 'thread-1', model: 'gpt-6.1-sol' });
    namer.saved(CHAT, { type: 'model', current: 'gpt-6.1-sol', choices });
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.asked[0]).toMatchObject({ provider: 'codex', model: 'gpt-6.1-sol', choices });
  });

  it('does not tell the list when the user named the chat first', async () => {
    const h = harness();
    h.deps.save = async () => false;
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    await namer.idle();
    expect(h.named).toEqual([]);
  });
});

describe('a user rename while the name is being made', () => {
  let dir: string;

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-namer-'));
  });

  afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

  it("wins: the name that comes after it is dropped, and the user's name stays", async () => {
    const store = createSavedChats({ secureStore: fakeSecureStore(), storeUsable: async () => true, dir: () => dir, now: () => 1 });
    store.begin({ chatId: CHAT, provider: 'claude', ownerId: OWNER, createdAt: 1 });
    await store.append(CHAT, first);
    let answer!: (reply: string) => void;
    const h = harness();
    h.deps.ask = () => new Promise((resolve) => (answer = resolve));
    h.deps.save = (chatId, title) => store.nameAutomatically(chatId, title);
    const namer = chatNamer(h.deps);
    namer.started(CHAT, 'claude');
    namer.saved(CHAT, first);
    await store.mark(CHAT, OWNER, { name: 'My backup chat' });
    answer('Backup failure on db-01');
    await namer.idle();
    expect((await store.list(OWNER)).chats.map((c) => [c.title, c.autoTitled])).toEqual([['My backup chat', false]]);
    expect(h.named).toEqual([]);
  });
});
