// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { chatMemories, listMemories, saveMemory } from '../memory-store.js';
import { makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const idsOf = (ports: ReturnType<typeof portsOf>) => chatMemories(ports).vaults.flatMap((v) => v.memories.map((m) => m.id));

afterEach(removeVaults);

describe('the order a chat loads memories in', () => {
  it('puts the most used first, then the newest change', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const a = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    clock.tick();
    const b = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    const c = saveMemory(ports, { text: 'I am on a Mac', about: 'you' }, claude);
    expect(idsOf(ports)).toEqual([c.id, b.id, a.id]);

    listMemories(ports, { query: 'zsh' });

    expect(idsOf(ports)).toEqual([a.id, c.id, b.id]);
  });
});

const line = (n: number) => `${String(n).padStart(2, '0')} ${'x'.repeat(296)}`;

describe('the load cap', () => {
  it('loads memories while their text totals at most 4,000 characters and counts the rest as left out', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = Array.from({ length: 14 }, (_, n) => {
      clock.tick();
      return saveMemory(ports, { text: line(n), about: 'you' }, claude);
    });

    const loaded = chatMemories(ports);

    expect(loaded.count).toBe(13);
    expect(loaded.leftOut).toBe(1);
    expect(idsOf(ports)).toEqual(saved.slice(1).reverse().map((m) => m.id));
  });

  it('holds exactly 4,000 characters when they fit', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    for (let n = 0; n < 13; n++) {
      clock.tick();
      saveMemory(ports, { text: line(n), about: 'you' }, claude);
    }
    clock.tick();
    saveMemory(ports, { text: 'y'.repeat(113), about: 'you' }, claude);
    expect(chatMemories(ports)).toMatchObject({ count: 14, leftOut: 0 });
    clock.tick();
    saveMemory(ports, { text: 'z', about: 'you' }, claude);
    expect(chatMemories(ports)).toMatchObject({ count: 14, leftOut: 1 });
  });

  it('counts characters, not bytes', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    for (let n = 0; n < 14; n++) {
      clock.tick();
      saveMemory(ports, { text: 'é'.repeat(285) + String(n).padStart(2, '0'), about: 'you' }, claude);
    }
    expect(chatMemories(ports)).toMatchObject({ count: 13, leftOut: 1 });
  });

  it('takes the cap across every vault the chat reaches, keeping each memory under its own vault', () => {
    const personal = makeVault('Personal');
    const work = makeVault('Work');
    const clock = tickingClock();
    const ports = portsOf([personal, work], clock);
    for (let n = 0; n < 7; n++) {
      clock.tick();
      saveMemory(ports, { text: line(n), about: 'you' }, claude);
      clock.tick();
      saveMemory(ports, { text: line(n + 7), about: 'vault', vault: work.id }, claude);
    }
    const loaded = chatMemories(ports);
    expect(loaded.count + loaded.leftOut).toBe(14);
    expect(loaded.leftOut).toBe(1);
    expect(loaded.vaults.map((v) => [v.vault.name, v.memories.length])).toEqual([['Personal', 6], ['Work', 7]]);
  });

  it('ranks a memory just saved by its use and time like any other', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const old = Array.from({ length: 13 }, (_, n) => {
      clock.tick();
      return saveMemory(ports, { text: line(n), about: 'you' }, claude);
    });
    old.forEach((_, n) => listMemories(ports, { query: line(n) }));
    clock.tick();
    const fresh = saveMemory(ports, { text: line(99), about: 'you' }, claude);

    expect(idsOf(ports)).not.toContain(fresh.id);
    expect(chatMemories(ports).leftOut).toBe(1);
  });
});
