// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { forgetMemories, listMemories, saveMemory } from '../memory-store.js';
import { fileMemoryUses, inMemoryUses } from '../memory-uses.js';
import { agentTeamMemory, makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const at = '2026-12-12T10:00:00.000Z';
const DAY_MS = 24 * 60 * 60 * 1000;
const after = (days: number) => new Date(Date.parse(at) + days * DAY_MS).toISOString();
const dirs: string[] = [];
const scratch = () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-uses-'));
  dirs.push(dir);
  return dir;
};

afterEach(() => {
  removeVaults();
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('what counts as a use', () => {
  it('counts a save once', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    expect(ports.uses.of(saved.id)).toEqual({ count: 1, at });
  });

  it('counts a repeat save of the same memory once each time, changed or not', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'I use zsh', about: 'you', replaces: [saved.id] }, claude);
    expect(ports.uses.of(saved.id)?.count).toBe(2);
    clock.tick();
    saveMemory(ports, { text: 'I use zsh on a Mac', about: 'you', replaces: [saved.id] }, claude);
    expect(ports.uses.of(saved.id)).toEqual({ count: 3, at: clock.now });
  });

  it('counts a memory_list with no query, or an empty one, as no use of any memory, so listing never resets a stale clock', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const zsh = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const mac = saveMemory(ports, { text: 'I am on a Mac', about: 'you' }, claude);

    listMemories(ports, {});
    listMemories(ports, { query: '' });
    listMemories(ports, { query: '   ' });

    expect([zsh.id, mac.id].map((id) => ports.uses.of(id))).toEqual([{ count: 1, at }, { count: 1, at }]);
  });

  it('counts each memory a memory_list lookup holds once, and none that were left out of it', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const zsh = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const mac = saveMemory(ports, { text: 'I am on a Mac', about: 'you' }, claude);

    listMemories(ports, { query: 'zsh' });

    expect(ports.uses.of(zsh.id)?.count).toBe(2);
    expect(ports.uses.of(mac.id)?.count).toBe(1);
  });

  it('does not count a chat loading the memory', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    expect(ports.uses.of(saved.id)?.count).toBe(1);
  });

  it('drops the uses of a forgotten memory', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    forgetMemories(ports, { ids: [saved.id] }, claude);
    expect(ports.uses.of(saved.id)).toBeNull();
  });

  it('gives a memory saved on another device no uses here', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const elsewhere = agentTeamMemory(home, 'Deploys go out on Tuesdays', { kind: 'user', device: 'ios' }, at);
    expect(ports.uses.of(elsewhere)).toBeNull();
    expect(listMemories(ports, {}).memories.map((m) => m.id)).toContain(elsewhere);
  });
});

describe('the uses kept on this computer', () => {
  it('writes only memory ids with counts and times, never text', () => {
    const dir = scratch();
    const file = path.join(dir, 'memory-uses.json');
    const home = makeVault('Personal');
    const ports = portsOf([home], { now: at }, { uses: fileMemoryUses(() => file) });
    const saved = saveMemory(ports, { text: 'My password hint is the cat', about: 'you' }, claude);
    listMemories(ports, { query: 'password' });

    const written = fs.readFileSync(file, 'utf8');
    expect(JSON.parse(written)).toEqual({ v: 1, uses: { [saved.id]: { n: 2, at } } });
    expect(written).not.toContain('password');
  });

  it('is read back by a later run and counts on from there', () => {
    const dir = scratch();
    const file = path.join(dir, 'chats', 'memory-uses.json');
    fileMemoryUses(() => file).record(['a', 'a', 'b'], at);

    const again = fileMemoryUses(() => file);
    expect(again.of('a')).toEqual({ count: 1, at });
    again.record(['a'], after(1));
    expect(fileMemoryUses(() => file).of('a')).toEqual({ count: 2, at: after(1) });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('starts empty from a file it cannot read, and the next use replaces it', () => {
    const dir = scratch();
    const file = path.join(dir, 'memory-uses.json');
    fs.writeFileSync(file, '{ not json');
    const uses = fileMemoryUses(() => file);
    expect(uses.of('a')).toBeNull();
    uses.record(['a'], at);
    expect(fileMemoryUses(() => file).of('a')?.count).toBe(1);
  });

  it('ignores records that are not a count and a time', () => {
    const dir = scratch();
    const file = path.join(dir, 'memory-uses.json');
    fs.writeFileSync(file, JSON.stringify({ v: 1, uses: { ok: { n: 2, at }, zero: { n: 0, at }, text: { n: 1, at: 5 }, odd: 'x' } }));
    const uses = fileMemoryUses(() => file);
    expect([uses.of('ok')?.count, uses.of('zero'), uses.of('text'), uses.of('odd')]).toEqual([2, null, null, null]);
  });

  it('keeps counting in memory when the file cannot be written', () => {
    const dir = scratch();
    const blocked = path.join(dir, 'a-file');
    fs.writeFileSync(blocked, 'x');
    const uses = fileMemoryUses(() => path.join(blocked, 'memory-uses.json'));
    uses.record(['a'], at);
    expect(uses.of('a')?.count).toBe(1);
  });

  it('moves the uses of merged memories onto the one that stays', () => {
    const uses = inMemoryUses();
    uses.record(['a', 'b', 'b'], at);
    uses.record(['b'], at);
    uses.merge('a', ['b', 'c'], after(1));
    expect([uses.of('a'), uses.of('b')]).toEqual([{ count: 1 + 2 + 1, at: after(1) }, null]);
  });
});

describe('stale memories', () => {
  /** What a list made at `now` says, from uses as they stood: listing is itself a use, so each check starts fresh. */
  const staleAt = (home: ReturnType<typeof makeVault>, id: string, now: string, usedAt?: string): boolean => {
    const uses = inMemoryUses();
    if (usedAt) uses.record([id], usedAt);
    return listMemories(portsOf([home], { now }, { uses }), {}).memories.find((m) => m.id === id)!.stale;
  };

  it('marks a memory with no use and no change in 180 days', () => {
    const home = makeVault('Personal');
    const saved = saveMemory(portsOf([home], { now: at }), { text: 'I use zsh', about: 'you' }, claude);
    expect(staleAt(home, saved.id, after(179))).toBe(false);
    expect(staleAt(home, saved.id, after(180))).toBe(true);
  });

  it('counts a use as well as a change', () => {
    const home = makeVault('Personal');
    const saved = saveMemory(portsOf([home], { now: at }), { text: 'I use zsh', about: 'you' }, claude);
    expect(staleAt(home, saved.id, after(200), after(100))).toBe(false);
    expect(staleAt(home, saved.id, after(280), after(100))).toBe(true);
  });

  it('counts a change made on another device, which leaves no use here', () => {
    const home = makeVault('Personal');
    const old = agentTeamMemory(home, 'Old note', { kind: 'user', device: 'ios' }, at);
    const recent = agentTeamMemory(home, 'Recent note', { kind: 'user', device: 'ios' }, after(250));
    expect([old, recent].map((id) => staleAt(home, id, after(300)))).toEqual([true, false]);
  });

  it('stays marked when the agent lists again, since a list with no query is no use', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home], { now: at });
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const later = portsOf([home], { now: after(400) }, { uses: ports.uses });
    expect(listMemories(later, {}).memories[0]).toMatchObject({ id: saved.id, stale: true });
    expect(listMemories(later, {}).memories[0]).toMatchObject({ id: saved.id, stale: true });
  });

  it('is marked before a lookup counts as a use of the memory it finds', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home], { now: at });
    const saved = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const later = portsOf([home], { now: after(400) }, { uses: ports.uses });
    expect(listMemories(later, { query: 'zsh' }).memories[0]).toMatchObject({ id: saved.id, stale: true });
    expect(listMemories(later, { query: 'zsh' }).memories[0]).toMatchObject({ id: saved.id, stale: false });
  });
});

describe('which memories are loaded', () => {
  it('marks a memory the load cap leaves out', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const ids = Array.from({ length: 14 }, (_, n) => {
      clock.tick();
      return saveMemory(ports, { text: `${String(n).padStart(2, '0')} ${'x'.repeat(296)}`, about: 'you' }, claude).id;
    });
    const listed = listMemories(ports, {}).memories;
    expect(listed.filter((m) => !m.loaded).map((m) => m.id)).toEqual([ids[0]]);
    expect(listMemories(ports, { query: 'zzz' }).memories).toEqual([]);
  });

  it('judges a filtered list against every memory, not only those listed', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const first = saveMemory(ports, { text: `00 ${'x'.repeat(296)}`, about: 'you' }, claude);
    for (let n = 1; n < 14; n++) {
      clock.tick();
      saveMemory(ports, { text: `${String(n).padStart(2, '0')} ${'x'.repeat(296)}`, about: 'you' }, claude);
    }
    const only = listMemories(ports, { query: '00 xxx' }).memories;
    expect(only.map((m) => [m.id, m.loaded])).toEqual([[first.id, false]]);
  });
});
