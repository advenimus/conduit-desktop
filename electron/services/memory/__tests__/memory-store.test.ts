// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { chatMemories, forgetMemories, listMemories, saveMemory, undoMemoryChange } from '../memory-store.js';
import { readMemory, readMemoryHistory } from '../memory-model.js';
import { anyRole, makeVault, portsOf, removeVaults, tickingClock } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };

afterEach(removeVaults);

describe('saving a memory', () => {
  it('writes one hidden document whose text and revision are sealed with the vault key', () => {
    const home = makeVault('Personal');
    const saved = saveMemory(portsOf([home]), { text: 'I like short answers', about: 'you' }, claude);

    const entry = home.vault.getEntryMeta(saved.id);
    expect(saved).toMatchObject({ vault: { id: home.id, name: 'Personal' }, about: 'you', status: 'saved' });
    expect([entry.entry_type, entry.name, entry.notes, entry.folder_id, entry.parent_entry_id, entry.tags]).toEqual(['document', 'Memory', null, null, null, []]);
    expect(entry.config.embedded).toEqual({});
    expect(entry.config.memory).toEqual({
      v: 1,
      about: 'you',
      author: claude,
      last_editor: { ...claude, at: '2026-12-12T10:00:00.000Z' },
      reviewed_at: '2026-12-12T10:00:00.000Z',
    });
    const sealed = entry.config.memory_text as string;
    expect(home.vault.openText(sealed, entry.id)).toBe('I like short answers');
    expect(entry.config.memory_history).toEqual([{ at: '2026-12-12T10:00:00.000Z', author: claude, text: sealed }]);
    expect(JSON.stringify(entry)).not.toContain('short answers');
  });
});

describe('what a memory may hold', () => {
  it('refuses a text longer than 300 characters or on more than one line, and saves nothing', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    expect(() => saveMemory(ports, { text: 'x'.repeat(301), about: 'you' }, claude)).toThrow(/at most 300 characters/);
    expect(() => saveMemory(ports, { text: 'I use a Mac\nand zsh', about: 'you' }, claude)).toThrow(/one line/);
    expect(saveMemory(ports, { text: 'é'.repeat(300), about: 'you' }, claude).status).toBe('saved');
    expect(home.vault.listEntries()).toHaveLength(1);
  });

  it('counts the length after a !!value!! becomes its ref, so a long secret value fits', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const token = 't'.repeat(400);

    const saved = saveMemory(ports, { text: `My lab API token is !!${token}!!`, about: 'you' }, claude);

    expect(saved.status).toBe('saved');
    const stored = home.vault.openText(home.vault.getEntryMeta(saved.id).config.memory_text as string, saved.id);
    expect(stored).toMatch(/^My lab API token is \{\{secret:[0-9a-f-]+(\|[^}]*)?\}\}$/);
    expect(stored).not.toContain(token);
  });
});

describe('what a chat loads', () => {
  it('holds every saved memory of the vaults it reaches, newest change first, opened', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const first = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    const second = saveMemory(ports, { text: 'Our servers run Ubuntu', about: 'vault' }, claude);

    expect(chatMemories(ports)).toEqual({
      vaults: [{
        vault: { id: home.id, name: 'Personal' },
        memories: [
          { id: second.id, text: 'Our servers run Ubuntu', about: 'vault' },
          { id: first.id, text: 'I like short answers', about: 'you' },
        ],
      }],
      count: 2,
      leftOut: 0,
      locked: 0,
      unreadVaults: 0,
      unreadable: 0,
    });
  });
});

describe('forgetting a memory', () => {
  it('deletes its entry, so no chat loads it, and says what was forgotten', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const kept = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const gone = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);

    const changes = forgetMemories(ports, { ids: [gone.id] }, claude);

    expect(changes).toEqual([{
      action: 'forgotten', vault: { id: home.id, name: 'Personal' }, memory_id: gone.id, text: 'I like short answers', about: 'you', author: claude,
      last_editor: { ...claude, at: '2026-12-12T10:00:00.000Z' }, reviewed_at: '2026-12-12T10:00:00.000Z',
    }]);
    expect(() => home.vault.getEntryMeta(gone.id)).toThrow();
    expect(chatMemories(ports).vaults[0].memories.map((m) => m.id)).toEqual([kept.id]);
  });

  it('refuses an id that is no memory in the vaults the chat reaches', () => {
    const home = makeVault('Personal');
    const asset = home.vault.createEntry({ name: 'web-01', entry_type: 'ssh', host: 'h' });
    expect(() => forgetMemories(portsOf([home]), { ids: [asset.id] }, claude)).toThrow(/No memory with id/);
    expect(home.vault.getEntryMeta(asset.id).name).toBe('web-01');
  });
});

describe('listing memories', () => {
  it('lists every memory the chat may load, with its vault, who saved it and when', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    expect(listMemories(ports, {})).toEqual({
      memories: [{ id: saved.id, vault: { id: home.id, name: 'Personal' }, about: 'you', text: 'I like short answers', saved_by: claude, at: '2026-12-12T10:00:00.000Z', loaded: true, stale: false, waiting_for_review: false }],
      skipped_vaults: [],
      unreadable: 0,
    });
    expect(listMemories(ports, { query: 'ubuntu' }).memories).toEqual([]);
    expect(listMemories(ports, { query: 'answers SHORT' }).memories.map((m) => m.id)).toEqual([saved.id]);
    expect(listMemories(ports, { query: 'short replies' }).memories).toEqual([]);
  });

  it('lists only the memories of the vault it names, by id or name, and refuses a vault the chat does not load from', () => {
    const home = makeVault('Personal');
    const lab = makeVault('Lab');
    const ports = portsOf([home, lab]);
    saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const inLab = saveMemory(ports, { text: 'Our servers run Ubuntu', about: 'vault', vault: 'Lab' }, claude);

    expect(listMemories(ports, { vault: 'Lab' }).memories.map((m) => m.id)).toEqual([inLab.id]);
    expect(listMemories(ports, { vault: lab.id }).memories.map((m) => m.id)).toEqual([inLab.id]);
    expect(() => listMemories(ports, { vault: 'Elsewhere' })).toThrow(/no memories from a vault "Elsewhere"/);
  });
});

describe('Undo on a memory note', () => {
  it('deletes a new memory', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    expect(saved.change).toEqual({ action: 'saved', vault: { id: home.id, name: 'Personal' }, memory_id: saved.id, text: 'I like short answers', at: '2026-12-12T10:00:00.000Z' });

    undoMemoryChange(ports, anyRole, saved.change!);

    expect(() => home.vault.getEntryMeta(saved.id)).toThrow();
  });

  it('gives an edited memory its previous text back as a new revision by the user', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    const edited = saveMemory(ports, { text: 'I like very short answers', about: 'you', replaces: [saved.id] }, claude);
    expect(edited.id).toBe(saved.id);
    expect(edited.change).toMatchObject({ action: 'edited', text: 'I like very short answers', before: 'I like short answers' });
    clock.tick();

    undoMemoryChange(ports, anyRole, edited.change!);

    expect(chatMemories(ports).vaults[0].memories).toEqual([{ id: saved.id, text: 'I like short answers', about: 'you' }]);
    const config = home.vault.getEntryMeta(saved.id).config;
    expect(readMemory(config)!.last_editor).toEqual({ kind: 'user', device: 'desktop', at: clock.now });
    expect(readMemoryHistory(config).map((r) => [r.author.kind, r.reason])).toEqual([['agent', undefined], ['agent', undefined], ['user', 'Undo agent edits']]);
  });

  it('makes a forgotten memory again, with its text and who saved it', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const [forgot] = forgetMemories(ports, { ids: [saved.id] }, claude);

    undoMemoryChange(ports, anyRole, forgot);

    const [again] = chatMemories(ports).vaults[0].memories;
    expect(again).toMatchObject({ text: 'I like short answers', about: 'you' });
    expect(readMemory(home.vault.getEntryMeta(again.id).config)!.author).toEqual(claude);
  });

  it('refuses when someone changed the memory since, and changes nothing', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    clock.tick();
    saveMemory(ports, { text: 'I like long answers', about: 'you', replaces: [saved.id] }, { kind: 'user', device: 'desktop' });

    expect(() => undoMemoryChange(ports, anyRole, saved.change!)).toThrow(/changed since/);
    expect(chatMemories(ports).vaults[0].memories[0].text).toBe('I like long answers');
  });

  it('works from a note read back after a restart', () => {
    const home = makeVault('Personal');
    const saved = saveMemory(portsOf([home]), { text: 'I like short answers', about: 'you' }, claude);
    const note = JSON.parse(JSON.stringify(saved.change));
    const key = Buffer.from(home.vault.getEncryptionKey());
    home.vault.lock();
    home.vault.unlockWithKey(key);

    undoMemoryChange(portsOf([home]), anyRole, note);

    expect(() => home.vault.getEntryMeta(saved.id)).toThrow();
  });
});

describe('no secrets in a memory', () => {
  it('turns a !!value!! span into a vault secret nested under the memory, keeping only its ref', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'The lab Wi-Fi password: !!hunter22-lab!!', about: 'you' }, claude);

    const [text] = chatMemories(ports).vaults[0].memories.map((m) => m.text);
    const ref = /\{\{secret:([0-9a-f-]{36})\|The lab Wi-Fi password\}\}/.exec(text);
    expect(ref).not.toBeNull();
    expect(text).not.toContain('hunter22-lab');
    const secret = home.vault.getEntry(ref![1]);
    expect([secret.password, secret.parent_entry_id]).toEqual(['hunter22-lab', saved.id]);
    expect(saved.change!.text).toBe(text);
  });

  it('refuses a text that holds a saved secret of an open vault in plain text, pointing to secret_create', () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme', 'team');
    team.vault.createEntry({ name: 'db admin', entry_type: 'credential', password: 'Pa55word-db' });
    expect(() => saveMemory(portsOf([home, team]), { text: 'The db password is Pa55word-db', about: 'you' }, claude)).toThrow(/secret_create/);
    expect(home.vault.listEntries()).toEqual([]);
    const marked = saveMemory(portsOf([home, team]), { text: 'The db password is !!Pa55word-db!!', about: 'you' }, claude);
    expect(marked.change!.text).toMatch(/^The db password is \{\{secret:[0-9a-f-]{36}\|The db password is\}\}$/);
  });

  it('refuses a ref to an entry outside the memory\'s vault', () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme', 'team');
    const cred = team.vault.createEntry({ name: 'db admin', entry_type: 'credential', password: 'Pa55word-db' });
    const own = home.vault.createEntry({ name: 'my login', entry_type: 'credential', password: 'mine-123456' });
    const ports = portsOf([home, team]);
    expect(() => saveMemory(ports, { text: `Sign in to the db with {{cred:${cred.id}}}`, about: 'you' }, claude)).toThrow(/not in the vault "Personal"/);
    expect(saveMemory(ports, { text: `Sign in to my NAS with {{cred:${own.id}}}`, about: 'you' }, claude).status).toBe('saved');
  });

  it('shows a plaintext span to the agent as [SECRET_n]', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const saved = saveMemory(ports, { text: 'placeholder', about: 'you' }, claude);
    const entry = home.vault.getEntryMeta(saved.id);
    home.vault.updateEntry(saved.id, { config: { ...entry.config, memory_text: home.vault.sealText('VPN code !!0000-vpn!! daily', saved.id) } });

    expect(chatMemories(ports).vaults[0].memories[0].text).toBe('VPN code [SECRET_1] daily');
    expect(listMemories(ports, {}).memories[0].text).toBe('VPN code [SECRET_1] daily');
  });

  it('keeps a secret in use while an older revision of the memory refers to it, and deletes secrets with the memory', () => {
    const home = makeVault('Personal');
    const clock = tickingClock();
    const ports = portsOf([home], clock);
    const saved = saveMemory(ports, { text: 'Lab code !!lab-code-77!!', about: 'you' }, claude);
    const secretId = home.vault.listEntries().find((e) => e.entry_type === 'credential')!.id;
    clock.tick();
    saveMemory(ports, { text: 'The lab has no code now', about: 'you', replaces: [saved.id] }, claude);
    expect((home.vault.getEntryMeta(secretId).config.embedded as { orphaned_at?: string }).orphaned_at).toBeUndefined();

    forgetMemories(ports, { ids: [saved.id] }, claude);
    expect(home.vault.listEntries()).toEqual([]);
  });
});

describe('a memory no key of the ring opens', () => {
  it('is left out of what a chat loads and lists, counted as unreadable, and never deleted', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home]);
    const kept = saveMemory(ports, { text: 'I use zsh', about: 'you' }, claude);
    const lost = saveMemory(ports, { text: 'I like short answers', about: 'you' }, claude);
    const entry = home.vault.getEntryMeta(lost.id);
    const foreign = Buffer.alloc(48, 7).toString('base64');
    home.vault.updateEntry(lost.id, { config: { ...entry.config, memory_text: foreign } });

    expect(chatMemories(ports)).toMatchObject({ vaults: [{ memories: [{ id: kept.id }] }], count: 1, unreadable: 1 });
    expect(listMemories(ports, {})).toMatchObject({ memories: [{ id: kept.id }], unreadable: 1 });
    expect(home.vault.getEntryMeta(lost.id).config.memory_text).toBe(foreign);
  });
});
