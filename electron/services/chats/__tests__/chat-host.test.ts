// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { ChatHost, type ProviderChat } from '../chat-host.js';
import type { ChatEvent, ChatEventEnvelope } from '../chat-events.js';
import { withContext, type ChatContext } from '../chat-context.js';
import { ChatApprovals } from '../chat-approvals.js';

class FakeChat implements ProviderChat {
  sent: string[] = [];
  closed = false;
  running = false;
  interrupted = 0;
  async interrupt() {
    this.interrupted += 1;
  }
  constructor(readonly chatId: string, readonly emit: (e: ChatEvent) => void) {}
  failNext: Error | null = null;
  ownWords: string[] = [];
  async send(text: string, ownWords?: string) {
    if (this.failNext) {
      const err = this.failNext;
      this.failNext = null;
      throw err;
    }
    this.sent.push(text);
    this.ownWords.push(ownWords ?? '');
    this.running = true;
    this.emit({ type: 'user_message', text });
  }
  close() {
    this.closed = true;
    this.emit({ type: 'ended' });
  }
}

class FakeModelChat extends FakeChat {
  models: string[] = [];
  efforts: Array<string | null> = [];
  async setModel(model: string) {
    this.models.push(model);
  }
  async setEffort(effort: string | null) {
    this.efforts.push(effort);
  }
}

function host(codexChanges = false) {
  const made: FakeChat[] = [];
  const published: ChatEventEnvelope[] = [];
  const startedWith: Array<{ model: string | null; effort?: string | null }> = [];
  let n = 0;
  const h = new ChatHost(
    {
      claude: (chatId, emit, options) => { startedWith.push(options); const c = new FakeModelChat(chatId, emit); made.push(c); return c; },
      codex: (chatId, emit, options) => { startedWith.push(options); const c = codexChanges ? new FakeModelChat(chatId, emit) : new FakeChat(chatId, emit); made.push(c); return c; },
    },
    (envelope) => published.push(envelope),
    () => `chat-${++n}`,
  );
  return { h, made, published, startedWith };
}

describe('the chats the host runs', () => {
  it('gives every chat its own provider chat, so two chats never share a process', async () => {
    const { h, made, published } = host();
    const a = h.start('claude');
    const b = h.start('claude');
    await h.send(a, 'to a');
    await h.send(b, 'to b');
    expect(made.map((c) => [c.chatId, c.sent])).toEqual([['chat-1', ['to a']], ['chat-2', ['to b']]]);
    expect(published).toEqual([
      { chatId: 'chat-1', event: { type: 'user_message', text: 'to a' } },
      { chatId: 'chat-2', event: { type: 'user_message', text: 'to b' } },
    ]);
  });

  it('names the chats that are working by their first message, as their questions name them', async () => {
    const { h } = host();
    const a = h.start('claude');
    h.start('codex');
    const c = h.start('codex');
    await h.send(a, 'Why is nas-01 slow');
    await h.send(c, '   ');
    expect(h.workingChats()).toEqual([
      { id: a, name: 'Why is nas-01 slow' },
      { id: c, name: 'Codex chat' },
    ]);
  });

  it('counts the chats with a reply in flight', async () => {
    const { h } = host();
    const a = h.start('claude');
    h.start('claude');
    await h.send(a, 'hi');
    expect(h.runningTurns()).toBe(1);
  });

  it('says which chat has a reply in flight', async () => {
    const { h } = host();
    const a = h.start('claude');
    const b = h.start('codex');
    await h.send(a, 'hi');
    expect([h.isRunning(a), h.isRunning(b), h.isRunning('gone')]).toEqual([true, false, false]);
  });

  it('closes a chat and forgets it; closing all closes every chat', async () => {
    const { h, made } = host();
    const a = h.start('claude');
    h.start('claude');
    h.close(a);
    expect(made[0].closed).toBe(true);
    await expect(h.send(a, 'hi')).rejects.toThrow(/not open/);
    h.closeAll();
    expect(made[1].closed).toBe(true);
  });

  it("stops only the named chat's reply", async () => {
    const { h, made } = host();
    const a = h.start('claude');
    h.start('claude');
    await h.interrupt(a);
    expect(made.map((c) => c.interrupted)).toEqual([1, 0]);
    await expect(h.interrupt('chat-9')).rejects.toThrow(/not open/);
  });

  it('refuses a provider it cannot run', () => {
    const h = new ChatHost({}, () => {});
    expect(() => h.start('codex')).toThrow(/Codex/);
  });

  it('names each new chat before its provider chat can publish anything, and says which chats are open', () => {
    const seen: string[] = [];
    const h = new ChatHost(
      { claude: (chatId, emit) => { emit({ type: 'notice', text: 'at once' }); return new FakeChat(chatId, emit); } },
      ({ chatId, event }) => seen.push(`${chatId} ${event.type}`),
      () => 'chat-1',
      (chatId, provider) => seen.push(`${chatId} started on ${provider}`),
    );
    h.start('claude');
    expect(seen).toEqual(['chat-1 started on claude', 'chat-1 notice']);
    expect(h.isOpen('chat-1')).toBe(true);
    h.close('chat-1');
    expect(h.isOpen('chat-1')).toBe(false);
  });
});

const NAS: ChatContext = { kind: 'asset', asset: { id: 'e-1', name: 'nas-01', type: 'ssh' }, vault: { id: 'v-1', name: 'Personal' } };

describe('a chat started with a context', () => {
  it("gives the provider the context ahead of the first message and shows the user their own words with the context's label", async () => {
    const { h, made, published } = host();
    const id = h.start('claude', { context: NAS });
    await h.send(id, 'Why is the pool degraded?');
    expect(made[0].sent).toEqual([withContext(NAS, 'Why is the pool degraded?')]);
    expect(published).toEqual([
      { chatId: id, event: { type: 'user_message', text: 'Why is the pool degraded?', context: 'About nas-01 in Personal' } },
    ]);
  });

  it("hands the provider chat the user's own words beside the message it sends", async () => {
    const { h, made } = host();
    const id = h.start('claude', { context: NAS });
    await h.send(id, 'Why is the pool degraded?');
    await h.send(id, 'And now?');
    expect(made[0].ownWords).toEqual(['Why is the pool degraded?', 'And now?']);
  });

  it('tells only the first message', async () => {
    const { h, made, published } = host();
    const id = h.start('claude', { context: NAS });
    await h.send(id, 'first');
    await h.send(id, 'second');
    expect(made[0].sent[1]).toBe('second');
    expect(published[1].event).toEqual({ type: 'user_message', text: 'second' });
  });

  it('keeps the context for the next try when the first message could not be sent', async () => {
    const { h, made } = host();
    const id = h.start('claude', { context: NAS });
    made[0].failNext = new Error('Claude Code is not installed.');
    await expect(h.send(id, 'first')).rejects.toThrow(/not installed/);
    await h.send(id, 'again');
    expect(made[0].sent.at(-1)).toBe(withContext(NAS, 'again'));
  });
});

describe('the provider and model of a chat', () => {
  it('keeps the provider a chat started on; another provider is another chat', () => {
    const { h } = host();
    const a = h.start('claude');
    const b = h.start('codex');
    expect(a).not.toBe(b);
    expect(h.providerOf(a)).toBe('claude');
    expect(h.providerOf(b)).toBe('codex');
  });

  it('starts the chat on the model chosen, or the provider default when none was', () => {
    const { h, startedWith } = host();
    h.start('codex', { model: 'gpt-6-luna' });
    h.start('claude');
    expect(startedWith).toEqual([{ model: 'gpt-6-luna', effort: null }, { model: null, effort: null }]);
  });

  it('changes the model inside a chat whose provider allows it', async () => {
    const { h, made } = host();
    const id = h.start('claude');
    await h.setModel(id, 'opus');
    expect((made[0] as FakeModelChat).models).toEqual(['opus']);
  });

  it('changes the model inside a Codex chat too', async () => {
    const { h, made } = host(true);
    const id = h.start('codex');
    await h.setModel(id, 'gpt-6.1-sol');
    expect((made[0] as FakeModelChat).models).toEqual(['gpt-6.1-sol']);
  });
});

describe('a chat continued on the other provider', () => {
  const from = { chatId: 'chat-old', provider: 'claude' as const, name: 'Check the backups' };

  it('records where it came from with its first event, and points the old chat at it once it starts', async () => {
    const { h, published } = host();
    const id = h.start('codex', { continuedFrom: from });
    expect(published).toEqual([]);
    await h.send(id, 'go on');
    expect(published).toEqual([
      { chatId: id, event: { type: 'continued', from: 'chat-old', provider: 'claude', name: 'Check the backups' } },
      { chatId: 'chat-old', event: { type: 'continued', to: id, provider: 'codex' } },
      { chatId: id, event: { type: 'user_message', text: 'go on' } },
    ]);
  });

  it('points an old chat still open here at the new one through its own transcript', async () => {
    const { h, published } = host();
    const old = h.start('claude');
    await h.send(old, 'Check the backups');
    const id = h.start('codex', { continuedFrom: { ...from, chatId: old } });
    await h.send(id, 'go on');
    expect(published.filter((p) => p.chatId === old).map((p) => p.event)).toEqual([
      { type: 'user_message', text: 'Check the backups' },
      { type: 'continued', to: id, provider: 'codex' },
    ]);
  });

  it('leaves the old chat alone when the new one never starts', () => {
    const { h, published } = host();
    const id = h.start('codex', { continuedFrom: from });
    h.close(id);
    expect(published.filter((p) => p.chatId === 'chat-old')).toEqual([]);
  });
});

describe('the effort of a chat', () => {
  it('starts the chat at the effort chosen, or the provider default when none was', () => {
    const { h, startedWith } = host();
    h.start('codex', { effort: 'high' });
    h.start('claude', { model: 'opus', effort: 'max' });
    h.start('claude');
    expect(startedWith).toEqual([{ model: null, effort: 'high' }, { model: 'opus', effort: 'max' }, { model: null, effort: null }]);
  });

  it("records the effort a chat starts at with its first event, so a saved chat shows it", async () => {
    const { h, published } = host();
    const id = h.start('claude', { effort: 'xhigh' });
    expect(published).toEqual([]);
    await h.send(id, 'hello');
    expect(published.map((p) => p.event)).toEqual([{ type: 'effort', current: 'xhigh' }, { type: 'user_message', text: 'hello' }]);
  });

  it('records nothing for a chat on the default effort', async () => {
    const { h, published } = host();
    await h.send(h.start('claude'), 'hello');
    expect(published.map((p) => p.event.type)).toEqual(['user_message']);
  });

  it('changes the effort inside a chat whose provider allows it', async () => {
    const { h, made } = host();
    const id = h.start('claude');
    await h.setEffort(id, 'low');
    await h.setEffort(id, null);
    expect((made[0] as FakeModelChat).efforts).toEqual(['low', null]);
  });

  it('says a chat keeps the effort it started with when its provider cannot change it', async () => {
    const { h } = host();
    const id = h.start('codex');
    await expect(h.setEffort(id, 'low')).rejects.toThrow('A Codex chat keeps the effort it started with. Start a new chat to use another effort.');
  });

  it('refuses an effort for a chat that is not open', async () => {
    const { h } = host();
    await expect(h.setEffort('nope', 'low')).rejects.toThrow();
  });
});

describe('the approval mode of a chat', () => {
  function withRules() {
    const rules = new ChatApprovals();
    const published: ChatEventEnvelope[] = [];
    let n = 0;
    const h = new ChatHost(
      { claude: (chatId, emit) => new FakeChat(chatId, emit) },
      (envelope) => published.push(envelope),
      () => `chat-${++n}`,
      undefined,
      {},
      undefined,
      rules,
    );
    return { h, rules, published };
  }

  it('starts the chat in the mode given, and records it with the first thing the chat says', async () => {
    const { h, rules, published } = withRules();
    const id = h.start('claude', { approvalMode: 'full_auto' });
    expect(rules.modeOf(id)).toBe('full_auto');
    expect(published).toEqual([]);
    await h.send(id, 'hello');
    expect(published.map((p) => p.event)).toEqual([{ type: 'approval_mode', mode: 'full_auto' }, { type: 'user_message', text: 'hello' }]);
  });

  it('keeps nothing of a chat closed before it said anything, such as one whose first message could not start it', async () => {
    const { h, published } = withRules();
    const id = h.start('claude', { approvalMode: 'full_auto' });
    h.close(id);
    expect(published).toEqual([]);
  });

  it('starts in Ask when no mode was given', () => {
    const { h, rules } = withRules();
    expect(rules.modeOf(h.start('claude'))).toBe('ask');
  });

  it('changes the mode of an open chat and records the change', async () => {
    const { h, rules, published } = withRules();
    const id = h.start('claude', { approvalMode: 'ask' });
    await h.send(id, 'hello');
    h.setApprovalMode(id, 'ask_for_changes');
    expect(rules.modeOf(id)).toBe('ask_for_changes');
    expect(published.at(-1)).toEqual({ chatId: id, event: { type: 'approval_mode', mode: 'ask_for_changes' } });
  });

  it('cannot change the mode of a chat that is not open', () => {
    const { h } = withRules();
    expect(() => h.setApprovalMode('chat-9', 'full_auto')).toThrow('This chat is not open.');
  });

  it('carries on a saved chat in the mode it recorded, with its This asset answers', async () => {
    const rules = new ChatApprovals();
    const published: ChatEventEnvelope[] = [];
    const h = new ChatHost({}, (envelope) => published.push(envelope), undefined, undefined, { codex: async (chatId, emit) => new FakeChat(chatId, emit) }, undefined, rules);
    const saved: ChatEvent[] = [
      { type: 'approval_mode', mode: 'ask' },
      { type: 'asset_allowed', vault_id: 'vault-a', asset_id: 'entry:web-01', tool_class: 'act' },
      { type: 'approval_mode', mode: 'ask_for_changes' },
    ];
    await h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null }, saved);
    expect(rules.modeOf('saved-chat')).toBe('ask_for_changes');
    expect(rules.decide('saved-chat', { toolClass: 'act', vaultId: 'vault-a', assetId: 'entry:web-01' })).toBe('run');
    expect(published.map((p) => p.event)).toEqual([{ type: 'approval_mode', mode: 'ask_for_changes' }]);
  });

  it('carries on a saved chat from before chats had modes in Ask, and asks everything after a failed start', async () => {
    const rules = new ChatApprovals();
    const h = new ChatHost({}, () => {}, undefined, undefined, { codex: async (chatId, emit) => new FakeChat(chatId, emit) }, undefined, rules);
    await h.resume('old-chat', 'codex', { conversationId: 'thread-1', model: null }, [{ type: 'user_message', text: 'hi' }]);
    expect(rules.modeOf('old-chat')).toBe('ask');
    const failing = new ChatHost({}, () => {}, undefined, undefined, { codex: async () => { throw new Error('Codex no longer has it.'); } }, undefined, rules);
    await expect(failing.resume('gone-chat', 'codex', { conversationId: 't', model: null }, [{ type: 'approval_mode', mode: 'full_auto' }])).rejects.toThrow('Codex no longer has it.');
    expect(rules.decide('gone-chat', { toolClass: 'act', vaultId: 'vault-a', assetId: null })).toBe('ask_normal');
  });

  it('forgets the rules of a chat that closed', () => {
    const { h, rules } = withRules();
    const id = h.start('claude', { approvalMode: 'full_auto' });
    h.close(id);
    expect(rules.modeOf(id)).toBe('ask');
  });
});

describe('continuing a saved chat', () => {
  function resumingHost(resume: (chatId: string, emit: (e: ChatEvent) => void) => Promise<ProviderChat>) {
    const published: ChatEventEnvelope[] = [];
    const asked: Array<{ chatId: string; conversationId: string; model: string | null }> = [];
    const started: string[] = [];
    const h = new ChatHost(
      { codex: (chatId, emit) => new FakeChat(chatId, emit) },
      (envelope) => published.push(envelope),
      () => 'new-chat',
      (chatId) => started.push(chatId),
      {
        codex: (chatId, emit, point) => {
          asked.push({ chatId, ...point });
          return resume(chatId, emit);
        },
      },
    );
    return { h, published, asked, started };
  }

  it('opens the chat again under its own id, on its saved conversation, and sends it messages', async () => {
    const { h, published, asked, started } = resumingHost(async (chatId, emit) => new FakeChat(chatId, emit));
    await h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: 'gpt-6-luna' });
    expect(asked).toMatchObject([{ chatId: 'saved-chat', conversationId: 'thread-1', model: 'gpt-6-luna' }]);
    expect(started).toEqual([]);
    expect(h.isOpen('saved-chat')).toBe(true);
    expect(h.providerOf('saved-chat')).toBe('codex');
    await h.send('saved-chat', 'carry on');
    expect(published).toEqual([{ chatId: 'saved-chat', event: { type: 'user_message', text: 'carry on' } }]);
  });

  it('replaces a chat whose provider stopped, and refuses while a reply runs', async () => {
    const opened: FakeChat[] = [];
    const { h } = resumingHost(async (chatId, emit) => {
      const c = new FakeChat(chatId, emit);
      opened.push(c);
      return c;
    });
    await h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null });
    await h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null });
    expect(opened[0].closed).toBe(true);
    await h.send('saved-chat', 'busy now');
    await expect(h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null })).rejects.toThrow('A reply is still running in this chat.');
    expect(opened).toHaveLength(2);
  });

  it('leaves the chat closed when the provider refuses, with its reason', async () => {
    const { h } = resumingHost(async () => {
      throw new Error('Codex no longer has it.');
    });
    await expect(h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null })).rejects.toThrow('Codex no longer has it.');
    expect(h.isOpen('saved-chat')).toBe(false);
  });

  it('closes the chat that opens after it was closed meanwhile', async () => {
    let finish!: (c: ProviderChat) => void;
    const late = new FakeChat('saved-chat', () => {});
    const { h } = resumingHost(() => new Promise((resolve) => (finish = resolve)));
    const resuming = h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null });
    await expect(h.resume('saved-chat', 'codex', { conversationId: 'thread-1', model: null })).rejects.toThrow('This chat is already continuing.');
    h.close('saved-chat');
    finish(late);
    await expect(resuming).rejects.toThrow('This chat was closed.');
    expect(late.closed).toBe(true);
    expect(h.isOpen('saved-chat')).toBe(false);
  });

  it('says when a provider cannot continue its chats', async () => {
    const { h } = host();
    await expect(h.resume('saved-chat', 'claude', { conversationId: 'session-1', model: null })).rejects.toThrow(
      'Claude chats cannot continue after a restart yet. Start a new chat to carry on.',
    );
  });
});
