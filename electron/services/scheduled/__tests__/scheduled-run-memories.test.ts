// @vitest-environment node
// A scheduled run loads its memories when it starts, from the vaults in the schedule's reach as they
// are then: a memory saved between two runs reaches the second, one forgotten does not, and a run
// with a locked vault in reach starts with the line saying so.
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { Scheduler } from '../scheduler.js';
import { ChatHost, type ProviderChat } from '../../chats/chat-host.js';
import { ChatReaches } from '../../chats/chat-reach.js';
import type { ChatEvent, ChatEventEnvelope } from '../../chats/chat-events.js';
import type { VaultReach } from '../../chats/vault-reach.js';
import { ConduitVault } from '../../vault/vault.js';
import { isUsable, OpenVaultRegistry } from '../../open-vaults.js';
import { appMemoryPorts } from '../../memory/app-memory.js';
import { inMemoryUses } from '../../memory/memory-uses.js';
import { chatMemories, forgetMemories, saveMemory } from '../../memory/memory-store.js';

const NO_TEAM = { agentMemory: () => 'unknown' as const, person: () => null };

class RunChat implements ProviderChat {
  running = false;
  constructor(
    private readonly emit: (e: ChatEvent) => void,
    readonly sent: string[],
  ) {}
  async send(text: string) {
    this.sent.push(text);
    this.emit({ type: 'user_message', text });
    this.emit({ type: 'turn_ended', outcome: 'done' });
  }
  async interrupt() {}
  close() {}
}

const START = Date.UTC(2026, 11, 3, 12);
const HOUR = 60 * 60 * 1000;
const USER = { kind: 'user', device: 'desktop' } as const;
const dirs: string[] = [];

function vaultFile(name: string): ConduitVault {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-scheduled-memory-'));
  dirs.push(dir);
  const vault = new ConduitVault(path.join(dir, `${name}.conduit`));
  vault.initializeWithKey(crypto.randomBytes(32));
  return vault;
}

function world() {
  const home = vaultFile('Home');
  const work = vaultFile('Work');
  const registry = new OpenVaultRegistry<ConduitVault>();
  registry.open({ id: 'v-home', kind: 'personal', vault: home });
  registry.open({ id: 'v-work', kind: 'personal', vault: work });
  const memoryHome = () => ({ path: home.getFilePath(), lineageId: 'v-home' });
  const uses = inMemoryUses();
  const reaches = new ChatReaches();
  const published: ChatEventEnvelope[] = [];
  const sent: string[][] = [];
  let n = 0;
  const host = new ChatHost(
    { claude: (_id, emit) => new RunChat(emit, (sent[sent.length] = [])) },
    (envelope) => published.push(envelope),
    () => `0000000${++n}-0000-4000-8000-000000000000`,
    () => {},
    {},
    { now: () => Date.now(), closeSessions: async () => {}, reaches, memories: (chatId) => chatMemories(appMemoryPorts(registry, reaches.of(chatId), memoryHome, uses, NO_TEAM)) },
  );
  const scheduler = new Scheduler({
    store: { status: async () => 'saved', load: async () => [], save: async () => {}, startOver: async () => {} },
    host,
    now: () => Date.now(),
    newId: () => 'f3b0c442-98fc-4c1c-b9e4-8f2d7a1e0c11',
    viewer: () => null,
    vaults: { isOpen: (id) => registry.get(id) !== null && isUsable(registry.get(id)!), anyOpen: () => registry.list().some(isUsable) },
    changed: () => {},
    plan: { runsAllowed: async () => true },
  });
  const everyone = () => appMemoryPorts(registry, null, memoryHome, uses, NO_TEAM);
  return {
    home,
    work,
    scheduler,
    sent,
    events: () => published.map((p) => p.event),
    save: (text: string, about: 'you' | 'vault' = 'you', vault?: string) => saveMemory(everyone(), { text, about, vault }, USER),
    forget: (id: string) => forgetMemories(everyone(), { ids: [id] }, { kind: 'agent', name: 'Claude' }),
  };
}

type World = ReturnType<typeof world>;

async function schedule(w: World, reach: VaultReach, memoryOff = false) {
  await w.scheduler.start();
  await w.scheduler.create({
    name: 'Patch report',
    instructions: 'Patch the web servers.',
    provider: 'claude',
    model: null,
    effort: null,
    approvalMode: 'full_auto',
    reach,
    memoryOff,
    timing: { kind: 'hours', every: 1, from: START },
  });
}

/** Lets the next run time pass and gives the first message the run's chat was sent. */
async function nextRun(w: World): Promise<string> {
  const before = w.sent.length;
  await vi.advanceTimersByTimeAsync(HOUR);
  expect(w.sent.length).toBe(before + 1);
  return w.sent[before][0];
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(START);
});
afterEach(() => {
  vi.useRealTimers();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe("a scheduled run's memories", () => {
  it('are read when the run starts, so one saved between two runs reaches the second and one forgotten does not reach the third', async () => {
    const w = world();
    await schedule(w, { kind: 'all' });
    const first = await nextRun(w);
    expect(first.startsWith('Context from Conduit: this chat is a run of the scheduled chat "Patch report"')).toBe(true);
    expect(first).not.toContain('memories');

    const saved = w.save('I like short answers');
    const second = await nextRun(w);
    expect(second.startsWith('Context from Conduit: memories the user, their team or their agents saved in Conduit.')).toBe(true);
    expect(second).toContain(`- "I like short answers" (id ${saved.id}, about the user)`);
    expect(second.indexOf('</memories>')).toBeLessThan(second.indexOf('this chat is a run of the scheduled chat "Patch report"'));
    expect(second.endsWith('\n\nPatch the web servers.')).toBe(true);

    w.forget(saved.id);
    expect(await nextRun(w)).not.toContain('short answers');
    expect(w.events().filter((e) => e.type === 'memories_loaded')).toEqual([{ type: 'memories_loaded', count: 1, locked: 0, unreadable: 0 }]);
  });

  it("come from the schedule's vaults as they are when the run starts, not as they were when it was made", async () => {
    const w = world();
    const early = w.save('A memory from before the schedule');
    await schedule(w, { kind: 'chosen', vaults: [{ id: 'v-work', name: 'Work' }] });
    w.forget(early.id);
    const late = w.save('A memory from after the schedule', 'you');
    const first = await nextRun(w);
    expect(first).not.toContain('before the schedule');
    expect(first).toContain(`(id ${late.id}, about the user)`);
  });

  it('leave out the memories of a vault outside the reach, keeping the ones about the user', async () => {
    const w = world();
    await schedule(w, { kind: 'chosen', vaults: [{ id: 'v-work', name: 'Work' }] });
    const inWork = w.save('Work servers are patched on Fridays', 'vault', 'Work');
    const inHome = w.save('Home servers are patched on Sundays', 'vault', 'Home');
    const about = w.save('I like short answers');
    const first = await nextRun(w);
    expect(first).toContain(`(id ${inWork.id}`);
    expect(first).toContain(`(id ${about.id}, about the user)`);
    expect(first).not.toContain(inHome.id);
  });

  it('start the run with a line for a locked vault in reach', async () => {
    const w = world();
    await schedule(w, { kind: 'all' });
    w.save('I like short answers');
    w.work.lock();
    const first = await nextRun(w);
    expect(first).toContain("Memories from 1 locked vault aren't loaded.");
    expect(first).toContain('I like short answers');
    expect(w.events().filter((e) => e.type === 'memories_loaded')).toEqual([{ type: 'memories_loaded', count: 1, locked: 1, unreadable: 0 }]);
  });

  it('are not loaded by any run of a scheduled chat set to not use memory, which the run is told', async () => {
    const w = world();
    await schedule(w, { kind: 'all' }, true);
    w.save('I like short answers');
    const first = await nextRun(w);
    const second = await nextRun(w);
    for (const text of [first, second]) {
      expect(text.startsWith('Context from Conduit: memory is off in this chat.')).toBe(true);
      expect(text).not.toContain('short answers');
      expect(text).toContain('this chat is a run of the scheduled chat "Patch report"');
      expect(text.endsWith('\n\nPatch the web servers.')).toBe(true);
    }
    expect(w.events().some((e) => e.type === 'memories_loaded')).toBe(false);
  });
});
