// @vitest-environment node
// Team memories waiting for review (spec M4.5, decision 13): an agent's new or changed team memory
// is left out of chats until a person keeps it; a change loads the last kept text meanwhile.
import { afterEach, describe, expect, it } from 'vitest';
import { deleteMemory, keepMemory, undoToKept } from '../memory-manage.js';
import type { MemoryMeta } from '../memory-model.js';
import { keptTextOf, waitsForReview } from '../memory-review.js';
import { memoryOverview } from '../memory-overview.js';
import { chatMemories, listMemories, saveMemory, type MemoryPorts } from '../memory-store.js';
import { makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };
const person = { kind: 'user' as const, device: 'desktop' as const };

afterEach(removeVaults);

const editorOf = () => 'editor' as const;

function world() {
  const home = makeVault('Personal');
  const team = makeVault('Acme Ops', 'team');
  const clock = tickingClock();
  const ports = portsOf([home, team], clock, { team: { [team.id]: 'allowed' }, person: 'Chris' });
  return { home, team, clock, ports };
}

const loadedTexts = (ports: MemoryPorts) => chatMemories(ports).vaults.flatMap((v) => v.memories.map((m) => m.text));

describe('a new agent-saved team memory', () => {
  it('is not loaded into any chat', () => {
    const { ports } = world();

    saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    expect(chatMemories(ports)).toMatchObject({ count: 0, vaults: [] });
  });
});

describe('Keep', () => {
  it('makes a new agent-saved team memory load for every member whose chat reaches the vault', () => {
    const { team, ports } = world();
    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    keepMemory(ports, editorOf, { vaultId: team.id, memoryId: saved.id });

    const sam = portsOf([makeVault('Sam personal'), team], { now: '2026-12-12T11:00:00.000Z' }, { team: { [team.id]: 'read_only' } });
    expect(loadedTexts(ports)).toEqual(['Restart servers only after 6 pm']);
    expect(loadedTexts(sam)).toEqual(['Restart servers only after 6 pm']);
  });

  it('counts as a use of the memory', () => {
    const { team, ports } = world();
    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);
    const before = ports.uses.of(saved.id)!.count;

    keepMemory(ports, editorOf, { vaultId: team.id, memoryId: saved.id });

    expect(ports.uses.of(saved.id)!.count).toBe(before + 1);
  });
});

describe("an agent's change of a kept team memory", () => {
  function kept() {
    const w = world();
    const first = saveMemory(w.ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, person);
    w.clock.tick();
    const edit = saveMemory(w.ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [first.id] }, claude);
    return { ...w, id: first.id, edit };
  }
  const target = (w: { team: { id: string }; id: string }) => ({ vaultId: w.team.id, memoryId: w.id });

  it('loads the last kept text until a person keeps the change', () => {
    const w = kept();

    expect(loadedTexts(w.ports)).toEqual(['Restart servers only after 6 pm']);
    expect(chatMemories(w.ports).vaults[0].memories[0].saved_by).toBe('Saved by Chris, Dec 12');

    keepMemory(w.ports, editorOf, target(w));

    expect(loadedTexts(w.ports)).toEqual(['Restart servers only after 8 pm']);
  });

  it('ranks the kept text by the memory\'s newest change, as the contract orders loads', () => {
    const w = kept();
    w.clock.now = '2026-12-12T09:00:00.000Z';
    const older = saveMemory(w.ports, { text: 'Deploys happen on Tuesdays', about: 'vault', vault: 'Acme Ops' }, person);
    w.clock.now = '2026-12-12T10:00:00.500Z';
    const between = saveMemory(w.ports, { text: 'Tickets go to the ops queue', about: 'vault', vault: 'Acme Ops' }, person);
    w.ports.uses.record([older.id, between.id], w.clock.now);

    expect(chatMemories(w.ports).vaults[0].memories.map((m) => m.id)).toEqual([w.id, between.id, older.id]);
  });

  it('goes back to the last kept text with Undo, for every member', () => {
    const w = kept();

    undoToKept(w.ports, editorOf, target(w));

    expect(loadedTexts(w.ports)).toEqual(['Restart servers only after 6 pm']);
    const overview = memoryOverview(w.ports, editorOf).vaults.find((v) => v.id === w.team.id)!;
    expect(overview.memories).toMatchObject([{ text: 'Restart servers only after 6 pm', waitingForReview: false }]);
  });

  it('is only Kept by a person who may write the vault', () => {
    const w = kept();

    expect(() => keepMemory(w.ports, () => 'viewer', target(w))).toThrow(/only read the vault "Acme Ops"/);
    expect(() => keepMemory(w.ports, () => null, target(w))).toThrow(/only read the vault "Acme Ops"/);
    expect(loadedTexts(w.ports)).toEqual(['Restart servers only after 6 pm']);
  });
});

describe('a memory a person saves or edits', () => {
  it('does not wait for review', () => {
    const { ports } = world();

    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, person);
    saveMemory(ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [saved.id] }, person);

    expect(loadedTexts(ports)).toEqual(['Restart servers only after 8 pm']);
    expect(listMemories(ports, {}).memories.map((m) => m.waiting_for_review)).toEqual([false]);
  });

  it("does not wait after a person edits an agent's team memory", () => {
    const { ports } = world();
    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    saveMemory(ports, { text: 'Restart servers only after 7 pm', about: 'vault', replaces: [saved.id] }, person);

    expect(loadedTexts(ports)).toEqual(['Restart servers only after 7 pm']);
  });
});

describe('personal memories', () => {
  it("never wait, even when an agent saves or changes them", () => {
    const { home, ports } = world();
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    saveMemory(ports, { text: 'I like very short answers', about: 'you', replaces: [saved.id] }, claude);

    expect(loadedTexts(ports)).toEqual(['I like very short answers']);
    expect(() => keepMemory(ports, editorOf, { vaultId: home.id, memoryId: saved.id })).toThrow(/not waiting for review/);
  });
});

describe('what an agent sees', () => {
  it('saves a team memory as waiting for review, and a personal one as saved', () => {
    const { ports } = world();

    const team = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);
    const mine = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const byPerson = saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault', vault: 'Acme Ops' }, person);

    expect([team.status, mine.status, byPerson.status]).toEqual(['waiting_for_review', 'saved', 'saved']);
    expect(saveMemory(ports, { text: 'Restart servers only after 7 pm', about: 'vault', replaces: [team.id] }, claude).status).toBe('waiting_for_review');
  });

  it('lists a waiting memory as it stands, flagged, and not loaded when new', () => {
    const { ports } = world();
    const fresh = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    expect(listMemories(ports, {}).memories).toMatchObject([{ id: fresh.id, text: 'Restart servers only after 6 pm', waiting_for_review: true, loaded: false }]);
    expect(listMemories(ports, { query: '6 pm' }).memories).toHaveLength(1);
  });

  it('lists a changed memory with its new text, and loaded because chats load its kept text', () => {
    const { ports, clock } = world();
    const first = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, person);
    clock.tick();
    saveMemory(ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [first.id] }, claude);

    expect(listMemories(ports, {}).memories).toMatchObject([{ text: 'Restart servers only after 8 pm', waiting_for_review: true, loaded: true }]);
  });
});

describe('Undo from review', () => {
  it('has nothing to go back to for a new memory, which is deleted instead', () => {
    const { team, ports } = world();
    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    expect(() => undoToKept(ports, editorOf, { vaultId: team.id, memoryId: saved.id })).toThrow(/new.*Delete it instead/);

    deleteMemory(ports, editorOf, { vaultId: team.id, memoryId: saved.id });
    expect(listMemories(ports, {}).memories).toEqual([]);
  });

  it('only counts the memory as kept when the kept text is the one it holds again', () => {
    const { team, ports, clock } = world();
    const first = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, person);
    clock.tick();
    saveMemory(ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [first.id] }, claude);
    clock.tick();
    saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', replaces: [first.id] }, claude);

    undoToKept(ports, editorOf, { vaultId: team.id, memoryId: first.id });

    expect(listMemories(ports, {}).memories.map((m) => m.waiting_for_review)).toEqual([false]);
  });
});

describe('the overview of a team vault', () => {
  it('says what chats load while a changed memory waits, and nothing for a new one', () => {
    const { team, ports, clock } = world();
    const first = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, person);
    clock.tick();
    saveMemory(ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [first.id] }, claude);
    saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault', vault: 'Acme Ops' }, claude);

    const group = memoryOverview(ports, editorOf).vaults.find((v) => v.id === team.id)!;

    const byText = Object.fromEntries(group.memories.map((m) => [m.text, m]));
    expect(byText['Restart servers only after 8 pm']).toMatchObject({ waitingForReview: true, keptText: 'Restart servers only after 6 pm' });
    expect(byText['Deploys go out on Fridays']).toMatchObject({ waitingForReview: true, keptText: null });
    expect(group.kept).toBe('Restart servers only after 6 pm'.length);
  });
});

describe('the review rule on its own', () => {
  const meta = (reviewedAt?: string): MemoryMeta => ({
    v: 1,
    about: 'vault',
    author: claude,
    last_editor: { ...claude, at: '2026-12-12T10:00:05.000Z' },
    ...(reviewedAt ? { reviewed_at: reviewedAt } : {}),
  });

  it('holds for a team memory not kept since its last change, and never for a personal one', () => {
    expect(waitsForReview('team', meta())).toBe(true);
    expect(waitsForReview('team', meta('2026-12-12T10:00:04.000Z'))).toBe(true);
    expect(waitsForReview('team', meta('2026-12-12T10:00:05.000Z'))).toBe(false);
    expect(waitsForReview('team', meta('2026-12-12T10:00:09.000Z'))).toBe(false);
    expect(waitsForReview('personal', meta())).toBe(false);
    expect(waitsForReview('personal', meta('2026-12-12T10:00:01.000Z'))).toBe(false);
  });

  it('has no kept text for a memory never kept, and refuses one whose kept revision no key opens', () => {
    const { team, clock } = world();
    const own = saveMemory(portsOf([team], clock, { team: { [team.id]: 'allowed' }, home: null }), { text: 'Deploys on Fridays', about: 'vault', vault: 'Acme Ops' }, claude);
    const config = team.vault.getEntryMeta(own.id).config;
    const readMeta = meta();

    expect(keptTextOf({ vault: team.vault }, { id: own.id, config }, readMeta)).toBeNull();

    const kept = { ...config, memory_history: [{ at: '2026-12-12T10:00:01.000Z', author: claude, text: 'not a sealed value' }] };
    expect(() => keptTextOf({ vault: team.vault }, { id: own.id, config: kept }, meta('2026-12-12T10:00:02.000Z'))).toThrowError(expect.objectContaining({ code: 'UNREADABLE' }));
  });
});
