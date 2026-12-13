// @vitest-environment node
// Memory with several vaults open (spec M4.2, M4.3): every memory lands in exactly one vault, and a
// chat loads only what its reach allows, plus the memory home's "about you" memories.
import { afterEach, describe, expect, it } from 'vitest';
import { chatMemories, listMemories, saveMemory, type ChatMemories } from '../memory-store.js';
import { forgetReads, makeVault, portsOf, readsOf, removeVaults, tickingClock, type TestVault } from './memory-vaults.js';

const claude = { kind: 'agent' as const, name: 'Claude' };

afterEach(removeVaults);

describe('where a memory about a vault lands', () => {
  it('is refused, with the vault named, when that vault is outside the chat reach', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const ports = portsOf([home, work], undefined, { reach: [home] });

    for (const vault of ['Work', ' Work ']) {
      expect(() => saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault', vault }, claude))
        .toThrow(expect.objectContaining({ code: 'VAULT_OUT_OF_REACH', message: expect.stringContaining(`This chat cannot reach the vault "Work". Vaults it can reach: "Personal" (id ${home.id}).`) }));
    }
    expect(work.vault.listEntries()).toEqual([]);
  });

  it('is refused as not open when the name matches no open vault', () => {
    const home = makeVault('Personal');
    expect(() => saveMemory(portsOf([home]), { text: 'Deploys go out on Fridays', about: 'vault', vault: 'Nowhere' }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_NOT_OPEN', message: expect.stringContaining('"Nowhere"') }));
  });

  it('is refused by id too, and lists "none is open" when the chat reaches no open vault', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const ports = portsOf([home, work], undefined, { reach: [] });

    expect(() => saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault', vault: work.id }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_OUT_OF_REACH', message: expect.stringContaining('cannot reach the vault "Work". Vaults it can reach: none is open.') }));
  });

  it('is refused when the chat reaches no open vault and the agent names none', () => {
    const home = makeVault('Personal');
    expect(() => saveMemory(portsOf([home], undefined, { reach: [] }), { text: 'Deploys go out on Fridays', about: 'vault' }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_NOT_OPEN', message: 'No vault this chat can reach is open.' }));
    expect(home.vault.listEntries()).toEqual([]);
  });

  it('is the vault the agent names with spaces around its name', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const saved = saveMemory(portsOf([home, work], undefined, { reach: [home] }), { text: 'Deploys go out on Fridays', about: 'vault', vault: '  Personal ' }, claude);
    expect(saved.vault.id).toBe(home.id);
  });

  it('is the vault the agent names, in reach and open', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const saved = saveMemory(portsOf([home, work]), { text: 'Deploys go out on Fridays', about: 'vault', vault: 'Work' }, claude);

    expect(saved).toMatchObject({ vault: { id: work.id, name: 'Work' }, about: 'vault', status: 'saved' });
    expect(work.vault.listEntries().map((e) => e.id)).toEqual([saved.id]);
    expect(home.vault.listEntries()).toEqual([]);
  });

  it('is the one vault the chat reaches when the agent names none', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const saved = saveMemory(portsOf([home, work], undefined, { reach: [work] }), { text: 'Deploys go out on Fridays', about: 'vault' }, claude);

    expect(saved.vault).toEqual({ id: work.id, name: 'Work' });
  });

  it('is refused with the reachable vaults listed when the chat reaches several and the agent names none', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const other = makeVault('Other');
    const ports = portsOf([home, work, other], undefined, { reach: [home, work] });

    let refusal: { code?: string; message?: string } = {};
    try {
      saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault' }, claude);
    } catch (e) {
      refusal = e as typeof refusal;
    }
    expect(refusal.code).toBe('VAULT_REQUIRED');
    expect(refusal.message).toContain(`"Personal" (id ${home.id}), "Work" (id ${work.id})`);
    expect(refusal.message).not.toContain('Other');
    expect([home, work, other].flatMap((v) => v.vault.listEntries())).toEqual([]);
  });

  it('is refused, with the vault named, when that vault is locked', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    work.locked = true;

    expect(() => saveMemory(portsOf([home, work]), { text: 'Deploys go out on Fridays', about: 'vault', vault: 'Work' }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_LOCKED', message: expect.stringContaining('"Work" is locked') }));
  });
});

describe('where a memory about the user lands', () => {
  it('is the memory home, even when the home is outside the chat reach', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const saved = saveMemory(portsOf([home, work], undefined, { reach: [work], home }), { text: 'I like short answers', about: 'you' }, claude);

    expect(saved).toMatchObject({ vault: { id: home.id, name: 'Personal' }, about: 'you', status: 'saved' });
    expect(work.vault.listEntries()).toEqual([]);
  });

  it('is refused, with the home named, when the home is locked or not open', () => {
    const home = makeVault('Personal');
    const work = makeVault('Work');
    home.locked = true;

    expect(() => saveMemory(portsOf([home, work], undefined, { home }), { text: 'I like short answers', about: 'you' }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_LOCKED', message: expect.stringContaining('"Personal"') }));
    expect(() => saveMemory(portsOf([work], undefined, { home: { closed: 'Personal' } }), { text: 'I like short answers', about: 'you' }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_NOT_OPEN', message: expect.stringContaining('"Personal"') }));
    expect(work.vault.listEntries()).toEqual([]);
  });
});

describe('a memory about the user with no memory home', () => {
  it('is refused, and saves nothing', () => {
    const work = makeVault('Work', 'team');
    expect(() => saveMemory(portsOf([work], undefined, { home: null }), { text: 'I like short answers', about: 'you' }, claude))
      .toThrow(expect.objectContaining({ code: 'NO_MEMORY_HOME', message: expect.stringContaining('no personal vault') }));
    expect(work.vault.listEntries()).toEqual([]);
  });
});

describe('an agent save meant for a team vault', () => {
  it('goes to the memory home as a memory about the user naming the team vault, and says the team did not get it', () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([home, team]);

    const saved = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude);

    expect(saved).toMatchObject({ vault: { id: home.id, name: 'Personal' }, about: 'you', status: 'saved_to_home_instead' });
    expect(saved.message).toMatch(/team vault "Acme Ops" did not get this memory/);
    expect(team.vault.listEntries()).toEqual([]);
    const [entry] = home.vault.listEntries();
    expect(home.vault.openText(entry.config.memory_text as string, entry.id)).toBe('About the team vault "Acme Ops": Restart servers only after 6 pm');
  });

  it('leaves a team memory as it is when the agent edits it, keeping the new text in the memory home', () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');
    const ports = portsOf([home, team]);
    const teamMemory = saveMemory(ports, { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, { kind: 'user', device: 'desktop' });

    const saved = saveMemory(ports, { text: 'Restart servers only after 8 pm', about: 'vault', replaces: [teamMemory.id] }, claude);

    expect(saved).toMatchObject({ vault: { id: home.id }, about: 'you', status: 'saved_to_home_instead' });
    expect(saved.id).not.toBe(teamMemory.id);
    expect(team.vault.openText(team.vault.getEntryMeta(teamMemory.id).config.memory_text as string, teamMemory.id)).toBe('Restart servers only after 6 pm');
  });

  it('is refused when the text with the team vault name before it would be too long, and saves nothing', () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');

    expect(() => saveMemory(portsOf([home, team]), { text: 'x'.repeat(290), about: 'vault', vault: 'Acme Ops' }, claude))
      .toThrow(expect.objectContaining({ code: 'INVALID_ARGUMENT', message: expect.stringContaining('the team vault\'s name before it') }));
    expect([home, team].flatMap((v) => v.vault.listEntries())).toEqual([]);
  });

  it('is refused, naming the home, when the memory home is locked', () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');
    home.locked = true;

    expect(() => saveMemory(portsOf([home, team], undefined, { home }), { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, claude))
      .toThrow(expect.objectContaining({ code: 'VAULT_LOCKED', message: expect.stringContaining('"Personal"') }));
    expect(team.vault.listEntries()).toEqual([]);
  });

  it("is saved in the team vault when a person saves it", () => {
    const home = makeVault('Personal');
    const team = makeVault('Acme Ops', 'team');
    const saved = saveMemory(portsOf([home, team]), { text: 'Restart servers only after 6 pm', about: 'vault', vault: 'Acme Ops' }, { kind: 'user', device: 'desktop' });

    expect(saved).toMatchObject({ vault: { id: team.id, name: 'Acme Ops' }, about: 'vault', status: 'saved' });
    expect(home.vault.listEntries()).toEqual([]);
  });
});

describe('what a chat loads with several vaults', () => {
  const person = { kind: 'user' as const, device: 'desktop' as const };

  /** Personal (the home) holds one memory about the user and one about itself; Work and Acme Ops one each. */
  function threeVaults() {
    const clock = tickingClock();
    const home = makeVault('Personal');
    const work = makeVault('Work');
    const team = makeVault('Acme Ops', 'team');
    const all = portsOf([home, work, team], clock);
    const save = (text: string, about: 'you' | 'vault', vault?: TestVault) => {
      clock.tick();
      return saveMemory(all, { text, about, ...(vault ? { vault: vault.id } : {}) }, person).id;
    };
    const ids = {
      you: save('I like short answers', 'you'),
      personal: save('My home lab runs Proxmox', 'vault', home),
      work: save('Deploys go out on Fridays', 'vault', work),
      team: save('Restart servers only after 6 pm', 'vault', team),
    };
    forgetReads(home, work, team);
    return { home, work, team, clock, ids };
  }

  const loaded = (m: ChatMemories) => m.vaults.map(({ vault, memories }) => [vault.name, memories.map((x) => x.text)]);

  it('holds the memories of every open vault, grouped by vault, for a chat that reaches all of them', () => {
    const { home, work, team } = threeVaults();
    const m = chatMemories(portsOf([home, work, team]));

    expect(loaded(m)).toEqual([
      ['Personal', ['My home lab runs Proxmox', 'I like short answers']],
      ['Work', ['Deploys go out on Fridays']],
      ['Acme Ops', ['Restart servers only after 6 pm']],
    ]);
    expect([m.count, m.locked]).toEqual([4, 0]);
  });

  it('holds every memory of the home when the home is among the chosen vaults', () => {
    const { home, work, team } = threeVaults();
    const m = chatMemories(portsOf([home, work, team], undefined, { reach: [home, work] }));

    expect(loaded(m)).toEqual([
      ['Personal', ['My home lab runs Proxmox', 'I like short answers']],
      ['Work', ['Deploys go out on Fridays']],
    ]);
  });

  it('holds only the "about you" memories of a home outside the chosen vaults, and never reads a vault outside the reach', () => {
    const { home, work, team } = threeVaults();
    const m = chatMemories(portsOf([home, work, team], undefined, { reach: [work] }));

    expect(loaded(m)).toEqual([
      ['Work', ['Deploys go out on Fridays']],
      ['Personal', ['I like short answers']],
    ]);
    expect(m.count).toBe(2);
    expect(readsOf(team)).toEqual([]);
  });

  it('counts a locked vault in reach and a locked home for the line, and reads neither', () => {
    const { home, work, team } = threeVaults();
    home.locked = true;
    team.locked = true;
    const m = chatMemories(portsOf([home, work, team], undefined, { reach: [work, team] }));

    expect(loaded(m)).toEqual([['Work', ['Deploys go out on Fridays']]]);
    expect([m.count, m.locked]).toEqual([1, 2]);
    expect(readsOf(home)).toEqual([]);
    expect(readsOf(team)).toEqual([]);
  });

  it('counts a locked home once when it is also in reach', () => {
    const { home, work, team } = threeVaults();
    home.locked = true;
    const m = chatMemories(portsOf([home, work, team], undefined, { reach: [home, work] }));

    expect([m.count, m.locked]).toEqual([1, 1]);
  });

  it('counts a home that is not open, and a chosen vault that is not open, as locked vaults', () => {
    const { work } = threeVaults();
    const m = chatMemories(portsOf([work], undefined, { home: { closed: 'Personal', id: 'personal-id' }, unopened: [{ id: 'other-id', name: 'Other' }] }));

    expect(loaded(m)).toEqual([['Work', ['Deploys go out on Fridays']]]);
    expect(m.locked).toBe(2);
    expect(listMemories(portsOf([work], undefined, { home: { closed: 'Personal', id: 'personal-id' }, unopened: [{ id: 'other-id', name: 'Other' }] }), {}).skipped_vaults).toEqual([
      { id: 'other-id', name: 'Other', reason: 'locked' },
      { id: 'personal-id', name: 'Personal', reason: 'locked' },
    ]);
  });

  it('counts a home that is not open when the chat chose no closed vault', () => {
    const { work } = threeVaults();
    expect(chatMemories(portsOf([work], undefined, { home: { closed: 'Personal', id: 'personal-id' } })).locked).toBe(1);
  });

  it('loads the reach alone for a user with no memory home', () => {
    const { work, team } = threeVaults();
    const m = chatMemories(portsOf([work, team], undefined, { home: null }));
    expect([m.count, m.locked]).toEqual([2, 0]);
  });

  it('counts a home that is not open once when the chat chose it', () => {
    const { work } = threeVaults();
    const m = chatMemories(portsOf([work], undefined, { home: { closed: 'Personal', id: 'personal-id' }, unopened: [{ id: 'personal-id', name: 'Personal' }] }));

    expect(m.locked).toBe(1);
  });
});

describe('a chosen vault that is not open', () => {
  it('refuses a save to it, by name or by id, as a locked vault with the vault named', () => {
    const home = makeVault('Personal');
    const ports = portsOf([home], undefined, { unopened: [{ id: 'lab-id', name: 'Lab' }, { id: 'work-id', name: 'Work' }] });

    for (const vault of ['Work', 'work-id']) {
      expect(() => saveMemory(ports, { text: 'Deploys go out on Fridays', about: 'vault', vault }, claude))
        .toThrow(expect.objectContaining({ code: 'VAULT_LOCKED', message: expect.stringContaining('"Work" is locked') }));
    }
    expect(home.vault.listEntries()).toEqual([]);
  });
});
