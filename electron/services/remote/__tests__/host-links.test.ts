// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { LinkRecord } from '../../pairing/host-pairing.js';
import { createHostLinks, type HostLinksDeps, type RelayEvents } from '../host-links.js';
import type { RemoteChats } from '../remote-chats.js';
import { pairedLink, RemotePhone } from './remote-phone.js';

interface FakeRelay extends RelayEvents {
  linkId: string;
  started: boolean;
  stopped: boolean;
  sent: Buffer[];
}

function withId(link: LinkRecord, linkId: string): LinkRecord {
  return { ...link, linkId };
}

function world() {
  const { link, phoneKey } = pairedLink();
  const other = withId(pairedLink().link, '92da6d77-680c-573a-b61a-43a3d5e9c88c');
  const stored: Record<string, LinkRecord[]> = { 'user-a': [link, other], 'user-b': [] };
  const listed: (string | null)[] = [];
  const gate: { wait: Promise<void> | null } = { wait: null };
  const failList = { next: false };
  const relays: FakeRelay[] = [];
  const state = { account: 'user-a' as string | null };
  const chats: RemoteChats = {
    info: vi.fn(),
    list: vi.fn(async () => ({ chats: [], needsYou: [] })),
    read: vi.fn(),
    send: vi.fn(),
    start: vi.fn(),
    watch: vi.fn(),
    question: vi.fn(),
    answer: vi.fn(),
  };
  const logged: unknown[] = [];
  const sendFails = { on: false };
  const deps: HostLinksDeps = {
    account: () => state.account,
    links: {
      list: async (account) => {
        listed.push(account);
        await gate.wait;
        if (failList.next) {
          failList.next = false;
          throw new Error('unreadable');
        }
        return stored[account] ?? [];
      },
    },
    openRelay: (opts) => {
      const relay: FakeRelay = {
        ...opts.events,
        linkId: opts.linkId,
        started: false,
        stopped: false,
        sent: [],
      };
      relays.push(relay);
      return {
        start: () => {
          relay.started = true;
        },
        send: (frame) => {
          if (sendFails.on) throw new Error('socket gone');
          relay.sent.push(Buffer.from(frame));
          return true;
        },
        stop: () => {
          relay.stopped = true;
        },
      };
    },
    chats,
    log: (entry) => logged.push(entry),
    now: () => 1,
  };
  const links = createHostLinks(deps);
  const running = () => relays.filter((r) => r.started && !r.stopped).map((r) => r.linkId).sort();
  const relayOf = (linkId: string) => relays.filter((r) => r.linkId === linkId).at(-1)!;
  async function connect(linkId = link.linkId) {
    const relay = relayOf(linkId);
    const phone = new RemotePhone(link, phoneKey);
    relay.onFrame(phone.hello());
    await vi.waitFor(() => expect(relay.sent.length).toBeGreaterThan(0));
    phone.answer(relay.sent.splice(0)[0]);
    return { relay, phone };
  }
  async function ask(c: { relay: FakeRelay; phone: RemotePhone }, t = 'chats.list') {
    c.relay.onFrame(c.phone.request(t).frames[0]);
    await new Promise((r) => setTimeout(r, 10));
    return c.phone.read(c.relay.sent.splice(0));
  }
  return { links, link, other, phoneKey, stored, relays, state, chats, logged, running, listed, gate, failList, sendFails, relayOf, connect, ask };
}

describe("this computer's links to its paired phones", () => {
  it('opens one relay link per pairing of the signed-in account, as host, and no second one on a later sync', async () => {
    const w = world();
    await w.links.sync();
    await w.links.sync();
    expect(w.running()).toEqual([w.link.linkId, w.other.linkId].sort());
    expect(w.relays).toHaveLength(2);
  });

  it('opens nothing signed out, and closes every link when the account signs out or changes', async () => {
    const w = world();
    w.state.account = null;
    await w.links.sync();
    expect(w.relays).toHaveLength(0);
    w.state.account = 'user-a';
    await w.links.sync();
    expect(w.running()).toHaveLength(2);
    w.state.account = 'user-b';
    await w.links.sync();
    expect(w.running()).toEqual([]);
    w.state.account = 'user-a';
    await w.links.sync();
    w.state.account = null;
    await w.links.sync();
    expect(w.running()).toEqual([]);
  });

  it('opens a link paired since, and closes one no longer kept', async () => {
    const w = world();
    w.stored['user-a'] = [w.link];
    await w.links.sync();
    expect(w.running()).toEqual([w.link.linkId]);
    w.stored['user-a'] = [w.other];
    await w.links.sync();
    expect(w.running()).toEqual([w.other.linkId]);
  });

  it('serves the paired phone through its relay link and names it in the log', async () => {
    const w = world();
    await w.links.sync();
    const relay = w.relays.find((r) => r.linkId === w.link.linkId)!;
    const phone = new RemotePhone(w.link, w.phoneKey);
    relay.onState('open');
    relay.onFrame(phone.hello());
    await vi.waitFor(() => expect(relay.sent).toHaveLength(1));
    phone.answer(relay.sent.shift()!);
    const req = phone.request('chats.list', undefined, 'l');
    relay.onFrame(req.frames[0]);
    await vi.waitFor(() => expect(relay.sent).toHaveLength(1));
    expect(phone.read(relay.sent)).toEqual([{ v: 1, re: 'l', ok: true, result: { chats: [], needsYou: [] } }]);
    expect(w.logged).toMatchObject([{ remoteName: "Sam's iPhone", request: 'chats.list', result: 'ran' }]);
  });

  it('ends the session when the relay link drops or the phone leaves, so the phone must start a new one', async () => {
    const w = world();
    await w.links.sync();
    const relay = w.relays.find((r) => r.linkId === w.link.linkId)!;
    const phone = new RemotePhone(w.link, w.phoneKey);
    const connect = async () => {
      relay.onFrame(phone.hello());
      await vi.waitFor(() => expect(relay.sent.length).toBeGreaterThan(0));
      phone.answer(relay.sent.splice(0)[0]);
    };
    await connect();
    relay.onState('waiting', 'closed 1006');
    relay.onFrame(phone.request('chats.list').frames[0]);
    await new Promise((r) => setTimeout(r, 10));
    expect(relay.sent).toEqual([]);
    await connect();
    relay.onPeer?.(false);
    relay.onFrame(phone.request('chats.list').frames[0]);
    await new Promise((r) => setTimeout(r, 10));
    expect(relay.sent).toEqual([]);
    expect(w.chats.list).not.toHaveBeenCalled();
  });

  it('does not open again a link the relay said was removed or taken by another connection, until the next start', async () => {
    const w = world();
    await w.links.sync();
    const relay = w.relays.find((r) => r.linkId === w.link.linkId)!;
    relay.onState('stopped', 'link');
    await w.links.sync();
    expect(w.running()).toEqual([w.other.linkId]);
    expect(w.relays).toHaveLength(2);
    const second = w.relays.find((r) => r.linkId === w.other.linkId)!;
    second.onState('stopped', 'replaced');
    await w.links.sync();
    expect(w.relays).toHaveLength(2);
    expect(w.running()).toEqual([]);
  });

  it('tells every open session the chat list changed', async () => {
    const w = world();
    await w.links.sync();
    const relay = w.relays.find((r) => r.linkId === w.link.linkId)!;
    const phone = new RemotePhone(w.link, w.phoneKey);
    relay.onFrame(phone.hello());
    await vi.waitFor(() => expect(relay.sent).toHaveLength(1));
    phone.answer(relay.sent.shift()!);
    w.links.changed();
    expect(phone.read(relay.sent)).toEqual([{ v: 1, t: 'chats.changed' }]);
  });

  it('opens a link again once it is kept again after being dropped', async () => {
    const w = world();
    await w.links.sync();
    w.stored['user-a'] = [w.other];
    await w.links.sync();
    w.stored['user-a'] = [w.link, w.other];
    await w.links.sync();
    expect(w.running()).toEqual([w.link.linkId, w.other.linkId].sort());
    expect(w.relays).toHaveLength(3);
  });

  it("serves the account the link was opened for: another account signed in here gets nothing until the links follow", async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    w.state.account = 'user-b';
    expect(await w.ask(c)).toMatchObject([{ ok: false, error: { code: 'refused' } }]);
    expect(w.chats.list).not.toHaveBeenCalled();
  });

  it("opens the same pairing anew for another account, with that account's own link", async () => {
    const w = world();
    w.stored['user-b'] = [w.link];
    await w.links.sync();
    w.state.account = 'user-b';
    await w.links.sync();
    expect(w.relays.filter((r) => r.linkId === w.link.linkId)).toHaveLength(2);
    expect(w.running()).toEqual([w.link.linkId]);
  });

  it('opens a link the relay ended for good again after signing out and in', async () => {
    const w = world();
    await w.links.sync();
    w.relayOf(w.link.linkId).onState('stopped', 'link');
    w.state.account = null;
    await w.links.sync();
    w.state.account = 'user-a';
    await w.links.sync();
    expect(w.running()).toEqual([w.link.linkId, w.other.linkId].sort());
  });

  it('keeps a link that waits on the plan or a drop, or stopped for another reason, and does not open it twice', async () => {
    const w = world();
    await w.links.sync();
    w.relayOf(w.link.linkId).onState('waiting', 'plan');
    w.relayOf(w.other.linkId).onState('stopped');
    await w.links.sync();
    expect(w.running()).toEqual([w.link.linkId, w.other.linkId].sort());
    expect(w.relays).toHaveLength(2);
  });

  it('keeps the session when the relay link opens or the phone comes up', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    c.relay.onState('open');
    c.relay.onPeer?.(true);
    expect(await w.ask(c)).toMatchObject([{ ok: true }]);
  });

  it('does not let a relay link replaced since close the one that replaced it', async () => {
    const w = world();
    await w.links.sync();
    const first = w.relayOf(w.link.linkId);
    w.stored['user-a'] = [w.other];
    await w.links.sync();
    w.stored['user-a'] = [w.link, w.other];
    await w.links.sync();
    first.onState('stopped', 'replaced');
    expect(w.running()).toContain(w.link.linkId);
  });

  it('asks for no links while signed out, and opens none for an account that signed out while they were read', async () => {
    const w = world();
    w.state.account = null;
    await w.links.sync();
    expect(w.listed).toEqual([]);
    w.state.account = 'user-a';
    let release!: () => void;
    w.gate.wait = new Promise((r) => (release = r));
    const syncing = w.links.sync();
    await vi.waitFor(() => expect(w.listed).toEqual(['user-a']));
    w.state.account = null;
    release();
    await syncing;
    expect(w.relays).toHaveLength(0);
  });

  it('keeps going after the links could not be read once, saying only what kind of failure it was', async () => {
    const w = world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    w.failList.next = true;
    await expect(w.links.sync()).rejects.toThrow('unreadable');
    await w.links.sync();
    expect(w.running()).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith('[remote] the links to paired phones could not be brought up to date', { name: 'Error' });
    warn.mockRestore();
  });

  it('serves a new session after an answer could not be sent, saying only what kind of failure it was', async () => {
    const w = world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await w.links.sync();
    const c = await w.connect();
    w.sendFails.on = true;
    await w.ask(c);
    await vi.waitFor(() => expect(warn).toHaveBeenCalledWith('[remote] a request from a paired phone failed', { name: 'Error' }));
    w.sendFails.on = false;
    expect(await w.ask(await w.connect())).toMatchObject([{ ok: true }]);
    warn.mockRestore();
  });

  it('closes everything on stop', async () => {
    const w = world();
    await w.links.sync();
    w.links.stop();
    expect(w.running()).toEqual([]);
  });
});
