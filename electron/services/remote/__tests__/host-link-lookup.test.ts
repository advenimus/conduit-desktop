// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { HostLink, type RemoteActionEntry } from '../host-link.js';
import type { RemoteChats } from '../remote-chats.js';
import { pairedLink, RemotePhone } from './remote-phone.js';

const QUESTION = {
  requestId: 'q-1',
  kind: 'normal' as const,
  choices: ['once', 'asset_in_chat', 'deny'],
  vault: { id: 'v1', name: 'Work' },
  agentName: 'Claude',
  selfDeclared: false,
  chat: { id: 'c1', name: 'Fix it' },
  mode: 'ask_for_changes',
  detail: { type: 'tool_call', tool: 'terminal_execute', tool_class: 'act', target: 'web-1', summary: 'uptime' },
  call: 'tag-1',
  title: 'Run a command on web-1?',
  why: 'This chat is in Ask for changes, so changes need your OK.',
  toolCallId: 'toolu_1',
};

function lookupWorld(opts: { plan?: boolean } = {}) {
  const { link, phoneKey } = pairedLink();
  const chats = {
    question: vi.fn(async (id: string) => (id === 'q-1' ? QUESTION : null)),
    answer: vi.fn(async () => 'accepted'),
    list: vi.fn(async () => ({ chats: [], needsYou: [QUESTION] })),
    send: vi.fn(),
    stop: vi.fn(),
    info: vi.fn(),
    summary: vi.fn(),
  } as unknown as RemoteChats & Record<string, ReturnType<typeof vi.fn>>;
  const sent: Buffer[] = [];
  const logged: RemoteActionEntry[] = [];
  const host = new HostLink(link, {
    chats,
    scheduled: { list: vi.fn(), setPaused: vi.fn(), runNow: vi.fn() },
    send: (frames) => sent.push(...frames),
    log: (entry) => logged.push(entry),
    signedIn: () => true,
    planAllows: async () => opts.plan ?? true,
    now: () => 1000,
    lookup: true,
  });
  const phone = new RemotePhone(link, phoneKey);
  const take = () => sent.splice(0);
  return {
    chats,
    logged,
    async connect() {
      await host.receive(phone.hello());
      phone.answer(take()[0]);
    },
    async ask(t: string, args?: Record<string, unknown>, id?: string) {
      const req = phone.request(t, args, id);
      for (const f of req.frames) await host.receive(f);
      return phone.read(take());
    },
  };
}

describe("a notification's look at the host", () => {
  it('fetches one waiting question, without what would let it be answered', async () => {
    const w = lookupWorld();
    await w.connect();
    const { call: _call, ...shown } = QUESTION;
    expect(await w.ask('question.get', { requestId: 'q-1' }, 'g')).toEqual([{ v: 1, re: 'g', ok: true, result: shown }]);
    expect(await w.ask('question.get', { requestId: 'q-gone' }, 'h')).toEqual([{ v: 1, re: 'h', ok: false, error: { code: 'already_answered', message: 'Already answered.' } }]);
    expect(w.logged.map((e) => [e.request, e.chatId, e.result])).toEqual([['question.get', 'c1', 'ran'], ['question.get', null, 'refused']]);
  });

  it('reads a question outside any chat', async () => {
    const w = lookupWorld();
    vi.mocked(w.chats.question).mockResolvedValueOnce({ ...QUESTION, chat: null });
    await w.connect();
    expect(await w.ask('question.get', { requestId: 'q-1' }, 'g')).toMatchObject([{ ok: true, result: { requestId: 'q-1', chat: null } }]);
    expect(w.logged.map((e) => e.chatId)).toEqual([null]);
  });

  it('refuses every other request, so a notification can only ever read the question it is about', async () => {
    const w = lookupWorld();
    await w.connect();
    for (const [t, args] of [
      ['question.answer', { requestId: 'q-1', call: 'tag-1', offer: 'o', choice: 'once' }],
      ['chats.list'],
      ['host.summary'],
      ['chat.send', { chatId: 'c1', text: 'hi' }],
      ['chat.stop', { chatId: 'c1' }],
    ] as const) {
      expect(await w.ask(t, args, 'x')).toEqual([{ v: 1, re: 'x', ok: false, error: { code: 'refused', message: 'Open Conduit to do that.' } }]);
    }
    expect(w.chats.answer).not.toHaveBeenCalled();
    expect(w.chats.list).not.toHaveBeenCalled();
    expect(w.chats.send).not.toHaveBeenCalled();
    expect(w.chats.stop).not.toHaveBeenCalled();
  });

  it('serves nothing when the plan does not include pairing', async () => {
    const w = lookupWorld({ plan: false });
    await w.connect();
    expect(await w.ask('question.get', { requestId: 'q-1' }, 'g')).toMatchObject([{ ok: false, error: { code: 'plan_needed' } }]);
    expect(w.chats.question).not.toHaveBeenCalled();
  });
});
