// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat, type ProviderChatResume } from '../chat-host.js';
import { isSavedEvent, type ChatEvent, type ChatEventEnvelope } from '../chat-events.js';
import { ChatApprovals } from '../chat-approvals.js';

/** A provider chat that can rewind: each message gets an id, and a reply that opens a session when asked to. */
class RewindingChat implements ProviderChat {
  running = false;
  rewinds: Array<[string, string]> = [];
  switches: string[] = [];
  failRewind: Error | null = null;
  /** What the provider says while it goes back or switches, as a Codex chat names its new conversation. */
  saysWhileMoving: ChatEvent[] = [];
  private n = 0;
  constructor(private readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    const id = `msg-${++this.n}`;
    this.emit({ type: 'user_message', id, text });
    if (text.startsWith('open ')) {
      this.emit({ type: 'tool_call', id: `t-${id}`, name: 'mcp__conduit__connection_open_entry', input: {} });
      this.emit({ type: 'tool_result', id: `t-${id}`, output: JSON.stringify({ id: text.slice(5) }), isError: false });
    }
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
  async rewind(messageId: string, part: string) {
    for (const e of this.saysWhileMoving) this.emit(e);
    if (this.failRewind) throw this.failRewind;
    this.rewinds.push([messageId, part]);
  }
  async switchBack(part: string) {
    for (const e of this.saysWhileMoving) this.emit(e);
    this.switches.push(part);
  }
}

class PlainChat implements ProviderChat {
  running = false;
  constructor(private readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.emit({ type: 'user_message', id: 'msg-1', text });
  }
  async interrupt() {}
  close() {}
}

function host(rules?: ChatApprovals) {
  const made: RewindingChat[] = [];
  const resumed: Array<{ chat: RewindingChat; point: ProviderChatResume }> = [];
  const published: ChatEventEnvelope[] = [];
  const closed: string[][] = [];
  let n = 0;
  const h = new ChatHost(
    {
      claude: (_chatId, emit) => {
        const c = new RewindingChat(emit);
        made.push(c);
        return c;
      },
      codex: (_chatId, emit) => new PlainChat(emit),
    },
    (envelope) => published.push(envelope),
    () => `id-${++n}`,
    undefined,
    {
      claude: async (_chatId, emit, point) => {
        const c = new RewindingChat(emit);
        resumed.push({ chat: c, point });
        return c;
      },
    },
    { now: () => 42, closeSessions: async (ids) => void closed.push([...ids]) },
    rules,
  );
  return { h, made, resumed, published, closed };
}

async function threeMessages() {
  const t = host();
  const chatId = t.h.start('claude');
  await t.h.send(chatId, t.h.typed('open s-1'));
  await t.h.send(chatId, t.h.typed('open s-2'));
  await t.h.send(chatId, t.h.typed('open s-3'));
  return { ...t, chatId };
}

describe('rewinding a chat', () => {
  it('asks the provider to go back to before the message, then publishes the marker of the hidden part', async () => {
    const { h, made, published, chatId } = await threeMessages();
    await h.rewind(chatId, 'msg-2', { closeSessions: false });
    expect(made[0].rewinds).toEqual([['msg-2', 'id-2']]);
    expect(published.at(-1)).toEqual({ chatId, event: { type: 'rewound', id: 'id-2', messageId: 'msg-2', at: 42 } });
  });

  it('says what the rewind will change before it happens', async () => {
    const { h, chatId } = await threeMessages();
    expect(await h.rewindPlan(chatId, 'msg-2')).toMatchObject({ text: 'open s-2', messages: 2, sessions: ['s-2', 's-3'] });
  });

  it('keeps the sessions open unless asked, and then closes only those opened after the point', async () => {
    const { h, closed, chatId } = await threeMessages();
    await h.rewind(chatId, 'msg-3', { closeSessions: false });
    expect(closed).toEqual([]);
    await h.rewind(chatId, 'msg-2', { closeSessions: true });
    expect(closed).toEqual([['s-2']]);
  });

  it('refuses while a reply runs, for a message not shown, and on a provider that cannot rewind', async () => {
    const { h, made, published, chatId } = await threeMessages();
    await h.rewind(chatId, 'msg-3', { closeSessions: false });
    await expect(h.rewind(chatId, 'msg-3', { closeSessions: false })).rejects.toThrow('That message is not in the chat any more.');
    made[0].running = true;
    await expect(h.rewind(chatId, 'msg-1', { closeSessions: false })).rejects.toThrow('Wait for the reply to finish, then rewind.');
    const codex = h.start('codex');
    await h.send(codex, h.typed('hi'));
    await expect(h.rewind(codex, 'msg-1', { closeSessions: false })).rejects.toThrow('Codex chats cannot be rewound in this version of Conduit.');
    expect(published.filter((p) => p.event.type === 'rewound')).toHaveLength(1);
  });

  it('publishes nothing and closes nothing when the provider could not go back', async () => {
    const { h, made, published, closed, chatId } = await threeMessages();
    made[0].failRewind = new Error('Claude could not go back.');
    const before = published.length;
    await expect(h.rewind(chatId, 'msg-2', { closeSessions: true })).rejects.toThrow('Claude could not go back.');
    expect(published).toHaveLength(before);
    expect(closed).toEqual([]);
    expect(await h.rewindPlan(chatId, 'msg-2')).not.toBeNull();
  });

  it('tells the chat its context again with the next message after a rewind to before the first message', async () => {
    const { h, made, published } = host();
    const chatId = h.start('claude', { context: { kind: 'asset', asset: { id: 'e-1', name: 'web-01', type: 'ssh' }, vault: { id: 'v-1', name: 'Personal' } } });
    await h.send(chatId, h.typed('go on'));
    await h.send(chatId, h.typed('and then'));
    await h.rewind(chatId, 'msg-2', { closeSessions: false });
    await h.send(chatId, h.typed('instead'));
    expect(published.map((p) => p.event).filter((e) => e.type === 'user_message').map((e) => [e.text, 'context' in e])).toEqual([
      ['go on', true], ['and then', false], ['instead', false],
    ]);
    await h.rewind(chatId, 'msg-1', { closeSessions: false });
    await h.send(chatId, h.typed('start over'));
    const last = published.map((p) => p.event).filter((e) => e.type === 'user_message').at(-1);
    expect(last).toMatchObject({ text: 'start over', context: 'About web-01 in Personal' });
    expect(made[0].rewinds.map(([m]) => m)).toEqual(['msg-2', 'msg-1']);
  });

  it('switches back to a hidden part the chat shows, and publishes it', async () => {
    const { h, made, published, chatId } = await threeMessages();
    await h.rewind(chatId, 'msg-2', { closeSessions: false });
    await expect(h.switchBack(chatId, 'nope')).rejects.toThrow('That hidden part is not in the chat any more.');
    await h.switchBack(chatId, 'id-2');
    expect(made[0].switches).toEqual(['id-2']);
    expect(published.at(-1)).toEqual({ chatId, event: { type: 'switched_back', id: 'id-2', at: 42 } });
    expect(await h.rewindPlan(chatId, 'msg-3')).toMatchObject({ text: 'open s-3' });
  });

  it('publishes what the provider said while going back or switching after the marker, so a saved chat reads in order', async () => {
    const { h, made, published, chatId } = await threeMessages();
    made[0].saysWhileMoving = [{ type: 'conversation', id: 'fork-1', model: null }];
    await h.rewind(chatId, 'msg-2', { closeSessions: false });
    expect(published.slice(-2).map((p) => p.event.type)).toEqual(['rewound', 'conversation']);
    made[0].saysWhileMoving = [{ type: 'notice', text: 'back on the first version' }];
    await h.switchBack(chatId, 'id-2');
    expect(published.slice(-2).map((p) => p.event.type)).toEqual(['switched_back', 'notice']);
  });

  it('still publishes what the provider said when it could not go back', async () => {
    const { h, made, published, chatId } = await threeMessages();
    made[0].saysWhileMoving = [{ type: 'notice', text: 'tried' }];
    made[0].failRewind = new Error('Claude could not go back.');
    await expect(h.rewind(chatId, 'msg-2', { closeSessions: false })).rejects.toThrow('Claude could not go back.');
    expect(published.at(-1)?.event).toEqual({ type: 'notice', text: 'tried' });
    await h.send(chatId, h.typed('after'));
    expect(published.at(-1)?.event.type).toBe('turn_ended');
  });
});

describe('rewinding a chat that continued after a restart', () => {
  const saved: ChatEvent[] = [
    { type: 'conversation', id: 'thread-a', model: null },
    { type: 'user_message', id: 'old-1', text: 'one' },
    { type: 'turn_ended', outcome: 'done' },
    { type: 'user_message', id: 'old-2', text: 'two' },
    { type: 'turn_ended', outcome: 'done' },
  ];

  it('hands the provider the lines of the saved chat, and rewinds a message from before the restart', async () => {
    const { h, resumed, published } = host();
    await h.resume('chat-1', 'claude', { conversationId: 'thread-a', model: null }, saved);
    expect(resumed[0].point.lines?.current.messages.map((m) => m.id)).toEqual(['old-1', 'old-2']);
    expect(await h.rewindPlan('chat-1', 'old-2')).toMatchObject({ text: 'two', messages: 1 });
    await h.rewind('chat-1', 'old-2', { closeSessions: false });
    expect(resumed[0].chat.rewinds).toEqual([['old-2', 'id-1']]);
    expect(published.at(-1)?.event).toEqual({ type: 'rewound', id: 'id-1', messageId: 'old-2', at: 42 });
    await h.switchBack('chat-1', 'id-1');
    expect(resumed[0].chat.switches).toEqual(['id-1']);
  });
});

describe('the approval rules through a rewind', () => {
  const WEB_01 = { toolClass: 'act' as const, vaultId: 'vault-a', assetId: 'entry:web-01' };

  async function ruledChat() {
    const rules = new ChatApprovals(() => true);
    const t = host(rules);
    const chatId = t.h.start('claude', { approvalMode: 'ask' });
    await t.h.send(chatId, t.h.typed('open s-1'));
    await t.h.send(chatId, t.h.typed('open s-2'));
    rules.allowAsset(chatId, { vaultId: 'vault-a', assetId: 'entry:web-01', toolClass: 'act' });
    await t.h.setApprovalMode(chatId, 'full_auto');
    return { ...t, rules, chatId };
  }

  it('belong to the chat: a rewind to before they were given keeps its mode and This asset answers', async () => {
    const { h, rules, chatId } = await ruledChat();
    await h.rewind(chatId, 'msg-1', { closeSessions: false });
    expect(rules.modeOf(chatId)).toBe('full_auto');
    rules.setMode(chatId, 'ask');
    expect(rules.decide(chatId, WEB_01)).toBe('run');
  });

  it('stay the same when switching back to a hidden part', async () => {
    const { h, rules, published, chatId } = await ruledChat();
    await h.rewind(chatId, 'msg-2', { closeSessions: false });
    const part = published.map((p) => p.event).find((e) => e.type === 'rewound')!;
    await h.switchBack(chatId, (part as { id: string }).id);
    expect(rules.modeOf(chatId)).toBe('full_auto');
    expect(rules.decide(chatId, { ...WEB_01, toolClass: 'look' })).toBe('run');
  });

  it('are read back whole when a saved chat that was rewound carries on', async () => {
    const { h, rules, published, chatId } = await ruledChat();
    await h.rewind(chatId, 'msg-1', { closeSessions: false });
    const saved = published.filter((p) => p.chatId === chatId).map((p) => p.event).filter(isSavedEvent);
    h.close(chatId);
    await h.resume(chatId, 'claude', { conversationId: 'session-1', model: null }, saved);
    expect(rules.modeOf(chatId)).toBe('full_auto');
    rules.setMode(chatId, 'ask');
    expect(rules.decide(chatId, WEB_01)).toBe('run');
  });
});
