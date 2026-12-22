// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scheduler } from '../scheduler.js';
import { ChatHost, type ProviderChat } from '../../chats/chat-host.js';
import { ChatApprovals } from '../../chats/chat-approvals.js';
import type { ChatEvent, ChatEventEnvelope } from '../../chats/chat-events.js';
import type { ApprovalMode } from '../../ai/approval-mode.js';

class FakeChat implements ProviderChat {
  running = false;
  constructor(readonly emit: (e: ChatEvent) => void) {}
  async send(text: string) {
    this.running = true;
    this.emit({ type: 'user_message', text });
  }
  async interrupt() {}
  close() {}
}

const START = Date.UTC(2026, 11, 3, 12);
const HOUR = 60 * 60 * 1000;

/** A scheduler on a real chat host whose chats follow real approval rules; the run time is an hour away. */
async function firstRun(approvalMode: ApprovalMode, fullAutoAllowed = true) {
  const rules = new ChatApprovals(() => fullAutoAllowed);
  const published: ChatEventEnvelope[] = [];
  let n = 0;
  const host = new ChatHost(
    { claude: (_id, emit) => new FakeChat(emit) },
    (envelope) => published.push(envelope),
    () => `0000000${++n}-0000-4000-8000-000000000000`,
    () => {},
    {},
    { now: () => Date.now(), closeSessions: async () => {} },
    rules,
  );
  const scheduler = new Scheduler({
    store: { status: async () => 'saved', load: async () => [], save: async () => {}, startOver: async () => {} },
    host,
    now: () => Date.now(),
    newId: () => 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11',
    viewer: () => null,
    vaults: { isOpen: () => true, anyOpen: () => true },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  });
  await scheduler.start();
  await scheduler.create({
    name: 'Patch report',
    instructions: 'Patch the web servers.',
    provider: 'claude',
    model: null,
    effort: null,
    approvalMode,
    reach: { kind: 'all' },
    memoryOff: false,
    timing: { kind: 'hours', every: 1, from: START },
  });
  await vi.advanceTimersByTimeAsync(HOUR);
  scheduler.stop();
  const [chatId] = host.openChats();
  return { chatId, rules, published };
}

const call = (toolClass: 'look' | 'act' | 'always-ask') => ({ toolClass, vaultId: 'v-home', assetId: 'entry:web-01' });

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => vi.useRealTimers());

describe("a run's approvals", () => {
  it('follow Ask for changes when the scheduled chat is set to Full auto and Full auto is locked', async () => {
    const { chatId, rules, published } = await firstRun('full_auto', false);
    expect(published[0].event).toEqual({ type: 'approval_mode', mode: 'ask_for_changes' });
    expect(rules.decide(chatId, call('look'))).toBe('run');
    expect(rules.decide(chatId, call('act'))).toBe('ask_normal');
  });

  it("follow the scheduled chat's own approval mode", async () => {
    const { chatId, rules, published } = await firstRun('full_auto');
    expect(rules.modeOf(chatId)).toBe('full_auto');
    expect(published[0].event).toEqual({ type: 'approval_mode', mode: 'full_auto' });
    expect(rules.decide(chatId, call('act'))).toBe('run');
    const asking = await firstRun('ask');
    expect(asking.rules.decide(asking.chatId, call('look'))).toBe('ask_normal');
  });

  it('always wait on the user for an always-ask action, even in Full auto', async () => {
    const { chatId, rules } = await firstRun('full_auto');
    expect(rules.decide(chatId, call('always-ask'))).toBe('ask_always');
  });
});
