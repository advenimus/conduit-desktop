// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { chatMemories, listMemories, saveMemory, undoMemoryChange } from '../memory-store.js';
import { tidyMemories } from '../memory-tidy.js';
import { readMemoryHistory } from '../memory-model.js';
import { anyRole, makeVault, portsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };

afterEach(removeVaults);

function world() {
  const home = makeVault('Personal');
  const clock = tickingClock();
  const ports = portsOf([home], clock);
  const save = (text: string, about: 'you' | 'vault' = 'you') => {
    clock.tick();
    return saveMemory(ports, { text, about }, claude).id;
  };
  const texts = (v: TestVault = home) => Object.fromEntries(chatMemories(portsOf([v], clock)).vaults.flatMap((x) => x.memories.map((m) => [m.id, m.text])));
  return { home, clock, ports, save, texts };
}

describe('memory_tidy', () => {
  it('merges repeats into the first memory and forgets the others, in one change that says what happened', () => {
    const { home, ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('My shell is zsh');
    const c = save('I like short answers');

    const change = tidyMemories(ports, { merge: [{ ids: [a, b], text: 'My shell is zsh' }] }, claude);

    expect(texts()).toEqual({ [a]: 'My shell is zsh', [c]: 'I like short answers' });
    expect(change).toMatchObject({
      action: 'tidied',
      merged: [{
        vault: { id: home.id, name: 'Personal' }, memory_id: a, text: 'My shell is zsh',
        edit: { action: 'edited', memory_id: a, text: 'My shell is zsh', before: 'I use zsh' },
        absorbed: [{ action: 'forgotten', memory_id: b, text: 'My shell is zsh' }],
      }],
      dropped: [],
    });
  });

  it('drops memories that are stale or wrong', () => {
    const { ports, save, texts } = world();
    const keep = save('I use zsh');
    const wrong = save('I use Windows');

    const change = tidyMemories(ports, { forget: [wrong] }, claude);

    expect(texts()).toEqual({ [keep]: 'I use zsh' });
    expect(change).toMatchObject({ action: 'tidied', merged: [], dropped: [{ action: 'forgotten', memory_id: wrong, text: 'I use Windows' }] });
  });

  it('does merges and drops together as one change', () => {
    const { ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('zsh is my shell');
    const old = save('Use Node 14');

    const change = tidyMemories(ports, { merge: [{ ids: [a, b], text: 'I use zsh' }], forget: [old] }, claude);

    expect(texts()).toEqual({ [a]: 'I use zsh' });
    expect(change.action === 'tidied' && [change.merged.length, change.dropped.length]).toEqual([1, 1]);
  });

  it('keeps the uses of the memories it merges on the one that stays', () => {
    const { ports, save } = world();
    const a = save('I use zsh');
    const b = save('My shell is zsh');
    listMemories(ports, { query: 'shell' });
    expect(ports.uses.of(b)?.count).toBe(2);

    tidyMemories(ports, { merge: [{ ids: [a, b], text: 'My shell is zsh' }] }, claude);

    expect(ports.uses.of(a)?.count).toBe(1 + 2 + 1);
    expect(ports.uses.of(b)).toBeNull();
  });

  it('refuses a merge across vaults, naming them, and changes nothing', () => {
    const personal = makeVault('Personal');
    const work = makeVault('Work');
    const clock = tickingClock();
    const ports = portsOf([personal, work], clock);
    const a = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude).id;
    clock.tick();
    const b = saveMemory(ports, { text: 'Work servers run Ubuntu', about: 'vault', vault: work.id }, claude).id;
    const c = saveMemory(ports, { text: 'Old note', about: 'vault', vault: work.id }, claude).id;

    expect(() => tidyMemories(ports, { merge: [{ ids: [a, b], text: 'Shell and servers' }], forget: [c] }, claude)).toThrowError(
      expect.objectContaining({ code: 'MERGE_ACROSS_VAULTS', message: expect.stringMatching(/stays inside one vault.*"Personal" and "Work"/) }),
    );

    const all = listMemories(ports, {}).memories;
    expect(all.map((m) => m.id).sort()).toEqual([a, b, c].sort());
    expect(all.find((m) => m.id === a)!.text).toBe('I use zsh');
  });

  it('refuses a merge of a memory about the user with one about the vault, so a vault memory cannot reach chats that do not reach its vault', () => {
    const { ports, save } = world();
    const you = save('I use zsh', 'you');
    const vault = save('Servers run Ubuntu', 'vault');
    expect(() => tidyMemories(ports, { merge: [{ ids: [you, vault], text: 'x' }] }, claude)).toThrowError(
      expect.objectContaining({ code: 'MERGE_ABOUT_DIFFERS', message: expect.stringMatching(/about the user.*about a vault.*cannot merge/) }),
    );
  });

  it('refuses a bad request before changing anything', () => {
    const { ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('zsh');
    const before = texts();
    const cases: [object, string, RegExp][] = [
      [{}, 'INVALID_ARGUMENT', /Nothing to tidy/],
      [{ merge: [{ ids: [a], text: 'x' }] }, 'INVALID_ARGUMENT', /at least two/],
      [{ merge: [{ ids: [a, b], text: 'x' }], forget: [b] }, 'INVALID_ARGUMENT', /once/],
      [{ merge: [{ ids: [a, a], text: 'x' }] }, 'INVALID_ARGUMENT', /once/],
      [{ merge: [{ ids: [a, b], text: 'x'.repeat(301) }] }, 'INVALID_ARGUMENT', /at most 300/],
      [{ merge: [{ ids: [a, b], text: 'two\nlines' }] }, 'INVALID_ARGUMENT', /one line/],
      [{ forget: [b, 'no-such-memory'] }, 'NOT_FOUND', /No memory with id/],
      [{ merge: [{ ids: [a, 'no-such-memory'], text: 'x' }] }, 'NOT_FOUND', /No memory with id/],
    ];
    for (const [input, code, message] of cases) expect(() => tidyMemories(ports, input, claude)).toThrowError(expect.objectContaining({ code, message: expect.stringMatching(message) }));
    expect(texts()).toEqual(before);
  });

  it('refuses a merged text that holds a saved secret, and changes nothing', () => {
    const { home, ports, save, texts } = world();
    home.vault.createEntry({ name: 'db', entry_type: 'ssh', host: 'h', username: 'u', password: 'hunter2-long-secret' });
    const a = save('I use zsh');
    const b = save('zsh');
    const before = texts();
    expect(() => tidyMemories(ports, { merge: [{ ids: [a, b], text: 'The db password is hunter2-long-secret' }] }, claude)).toThrowError(
      expect.objectContaining({ code: 'SECRET_IN_MEMORY' }),
    );
    expect(texts()).toEqual(before);
  });

  it('refuses to forget or merge away a memory that owns a vault secret, which Undo could not bring back', () => {
    const { ports, save, texts } = world();
    const withSecret = saveMemory(ports, { text: 'The api key is !!sk-live-123456!!', about: 'you' }, claude).id;
    const other = save('zsh');
    const before = texts();
    expect(() => tidyMemories(ports, { forget: [withSecret] }, claude)).toThrowError(expect.objectContaining({ code: 'HOLDS_SECRET', message: expect.stringMatching(/holds a vault secret.*memory_forget/) }));
    expect(() => tidyMemories(ports, { merge: [{ ids: [other, withSecret], text: 'x' }] }, claude)).toThrowError(expect.objectContaining({ code: 'HOLDS_SECRET', message: expect.stringMatching(/holds a vault secret.*memory_forget/) }));
    expect(texts()).toEqual(before);
  });

  it('trims the merged text', () => {
    const { ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('zsh');
    tidyMemories(ports, { merge: [{ ids: [a, b], text: '  I use zsh and fish \t' }] }, claude);
    expect(texts()).toEqual({ [a]: 'I use zsh and fish' });
  });

  it('checks every merge before writing the first, so a refused tidy changes nothing', () => {
    const { home, ports, save, texts } = world();
    home.vault.createEntry({ name: 'db', entry_type: 'ssh', host: 'h', username: 'u', password: 'hunter2-long-secret' });
    const [a, b, c, d] = [save('I use zsh'), save('zsh'), save('I like short answers'), save('short answers')];
    const before = texts();
    expect(() =>
      tidyMemories(ports, { merge: [{ ids: [a, b], text: 'zsh' }, { ids: [c, d], text: 'The db password is hunter2-long-secret' }] }, claude),
    ).toThrowError(expect.objectContaining({ code: 'SECRET_IN_MEMORY' }));
    expect(texts()).toEqual(before);
  });

  it('turns a !!value!! in a merged text into a vault secret, and the note holds only its ref', () => {
    const { ports, save } = world();
    const a = save('I use zsh');
    const b = save('zsh');
    const change = tidyMemories(ports, { merge: [{ ids: [a, b], text: 'The api key is !!sk-live-123456!!' }] }, claude);
    const [merge] = change.merged;
    expect(JSON.stringify(change)).not.toContain('sk-live-123456');
    expect(merge.text).toMatch(/^The api key is \{\{secret:/);
    expect(merge.edit?.text).toBe(merge.text);
  });

  it('may rewrite the first memory of a merge that owns a secret', () => {
    const { ports, save } = world();
    const withSecret = saveMemory(ports, { text: 'The api key is !!sk-live-123456!!', about: 'you' }, claude).id;
    const other = save('I use zsh');
    const change = tidyMemories(ports, { merge: [{ ids: [withSecret, other], text: 'I use zsh' }] }, claude);
    expect(change.action).toBe('tidied');
    expect(change.merged[0].edit?.before).toMatch(/^The api key is \{\{secret:/);
  });

  it('keeps an agent out of team memories until the team lets agents save there', () => {
    const team = makeVault('Acme Ops', 'team');
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home, team], clock);
    const a = saveMemory(ports, { text: 'Deploys on Tuesday', about: 'vault', vault: team.id }, { kind: 'user', device: 'desktop' }).id;
    const b = saveMemory(ports, { text: 'We deploy Tuesdays', about: 'vault', vault: team.id }, { kind: 'user', device: 'desktop' }).id;

    expect(() => tidyMemories(ports, { merge: [{ ids: [a, b], text: 'Deploys on Tuesday' }] }, claude)).toThrowError(
      expect.objectContaining({ code: 'TEAM_MEMORY_READ_ONLY', message: expect.stringContaining('"Acme Ops"') }),
    );
    expect(() => tidyMemories(ports, { forget: [a] }, claude)).toThrowError(expect.objectContaining({ code: 'TEAM_MEMORY_READ_ONLY' }));
    expect(tidyMemories(ports, { merge: [{ ids: [a, b], text: 'Deploys on Tuesday' }] }, { kind: 'user', device: 'desktop' }).action).toBe('tidied');
  });

  it("lets an editor's or admin's agent tidy team memories while the switch is on, and says why it may not when it is off", () => {
    const team = makeVault('Acme Ops', 'team');
    const home = makeVault('Personal');
    const clock = tickingClock();
    const person = { kind: 'user' as const, device: 'desktop' as const };
    const allowed = portsOf([home, team], clock, { team: { [team.id]: 'allowed' } });
    const a = saveMemory(allowed, { text: 'Deploys on Tuesday', about: 'vault', vault: team.id }, person).id;
    const b = saveMemory(allowed, { text: 'We deploy Tuesdays', about: 'vault', vault: team.id }, person).id;
    const c = saveMemory(allowed, { text: 'Old rule', about: 'vault', vault: team.id }, person).id;

    expect(() => tidyMemories(portsOf([home, team], clock, { team: { [team.id]: 'off' } }), { forget: [c] }, claude))
      .toThrowError(expect.objectContaining({ code: 'TEAM_MEMORY_READ_ONLY', message: expect.stringContaining('turned off "Agents can save team memories"') }));
    const change = tidyMemories(allowed, { merge: [{ ids: [a, b], text: 'Deploys go out on Tuesdays' }], forget: [c] }, claude);

    expect(change.merged.map((m) => m.memory_id)).toEqual([a]);
    expect(change.dropped.map((d) => d.memory_id)).toEqual([c]);
    expect(listMemories(allowed, {}).memories.map((m) => m.text)).toEqual(['Deploys go out on Tuesdays']);
  });

  it('changes nothing when a part it may not change is a team memory: not the merge, not a personal memory', () => {
    const team = makeVault('Acme Ops', 'team');
    const home = makeVault('Personal');
    const clock = tickingClock();
    const person = { kind: 'user' as const, device: 'desktop' as const };
    const off = portsOf([home, team], clock, { team: { [team.id]: 'off' } });
    const a = saveMemory(off, { text: 'Deploys on Tuesday', about: 'vault', vault: team.id }, person).id;
    const b = saveMemory(off, { text: 'We deploy Tuesdays', about: 'vault', vault: team.id }, person).id;
    const mine = [saveMemory(off, { text: 'I like short answers', about: 'you' }, claude).id, saveMemory(off, { text: 'I like brief answers', about: 'you' }, claude).id];
    const before = listMemories(off, {}).memories.map((m) => m.text).sort();

    for (const input of [{ merge: [{ ids: [a, b], text: 'Deploys go out on Tuesdays' }] }, { merge: [{ ids: mine, text: 'I like short answers' }], forget: [a] }]) {
      expect(() => tidyMemories(off, input, claude)).toThrowError(expect.objectContaining({ code: 'TEAM_MEMORY_READ_ONLY' }));
      expect(listMemories(off, {}).memories.map((m) => m.text).sort()).toEqual(before);
    }
  });
});

describe('Undo of a tidy', () => {
  it('brings back every merged and every dropped memory with one Undo', () => {
    const { home, ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('My shell is zsh');
    const c = save('I like short answers');
    const d = save('Use Node 14');
    const e = save('I use Windows');
    const before = Object.values(texts()).sort();

    const change = tidyMemories(ports, { merge: [{ ids: [a, b, c], text: 'zsh, short answers' }], forget: [d, e] }, claude);
    expect(Object.values(texts())).toEqual(['zsh, short answers']);

    undoMemoryChange(ports, anyRole, change);

    expect(Object.values(texts()).sort()).toEqual(before);
    expect(texts()[a]).toBe('I use zsh');
    const revisions = readMemoryHistory(home.vault.getEntryMeta(a).config);
    expect(revisions.at(-1)?.author.kind).toBe('user');
  });

  it('works from a note read back after a restart', () => {
    const { ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('My shell is zsh');
    const change = tidyMemories(ports, { merge: [{ ids: [a, b], text: 'zsh' }] }, claude);

    undoMemoryChange(ports, anyRole, JSON.parse(JSON.stringify(change)));

    expect(Object.values(texts()).sort()).toEqual(['I use zsh', 'My shell is zsh']);
  });

  it('restores a merge that left its first memory as it was', () => {
    const { ports, save, texts } = world();
    const a = save('I use zsh');
    const b = save('My shell is zsh');
    const change = tidyMemories(ports, { merge: [{ ids: [a, b], text: 'I use zsh' }] }, claude);
    expect(change.action === 'tidied' && change.merged[0].edit).toBeNull();
    undoMemoryChange(ports, anyRole, change);
    expect(Object.values(texts()).sort()).toEqual(['I use zsh', 'My shell is zsh']);
  });

  it('changes nothing when a merged memory changed since, and says to use Settings', () => {
    const { ports, clock, save, texts } = world();
    const a = save('I use zsh');
    const b = save('My shell is zsh');
    const d = save('Use Node 14');
    const change = tidyMemories(ports, { merge: [{ ids: [a, b], text: 'zsh' }], forget: [d] }, claude);
    clock.tick();
    saveMemory(ports, { text: 'zsh and fish', about: 'you', replaces: [a] }, claude);
    const during = texts();

    expect(() => undoMemoryChange(ports, anyRole, change)).toThrowError(expect.objectContaining({ code: 'CHANGED_SINCE' }));
    expect(texts()).toEqual(during);
  });

  it('changes nothing when one of its vaults is locked', () => {
    const personal = makeVault('Personal');
    const work = makeVault('Work');
    const clock = tickingClock();
    const open = portsOf([personal, work], clock);
    const a = saveMemory(open, { text: 'I use zsh', about: 'you' }, claude).id;
    const b = saveMemory(open, { text: 'Old note', about: 'vault', vault: work.id }, claude).id;
    const change = tidyMemories(open, { forget: [a, b] }, claude);
    work.locked = true;
    const locked = portsOf([personal, work], clock);

    expect(() => undoMemoryChange(locked, anyRole, change)).toThrowError(expect.objectContaining({ code: 'VAULT_LOCKED' }));
    expect(chatMemories(portsOf([personal], clock)).count).toBe(0);
  });
});
