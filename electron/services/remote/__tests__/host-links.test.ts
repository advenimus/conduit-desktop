// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { LinkRecord } from '../../pairing/host-pairing.js';
import { createHostLinks, type HostLinksDeps, type RelayEvents } from '../host-links.js';
import type { RemoteChats } from '../remote-chats.js';
import { pairedLink, RemotePhone } from './remote-phone.js';
import { LOOKUP_LANE } from '../../pairing/link-frame.js';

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
    summary: vi.fn(),
    list: vi.fn(async () => ({ chats: [], needsYou: [] })),
    read: vi.fn(),
    send: vi.fn(),
    stop: vi.fn(),
    submit: vi.fn(async () => ({ outcome: 'sent' as const })),
    queueRemove: vi.fn(async () => {}),
    queueSendNow: vi.fn(async () => ({ outcome: 'sent' as const })),
    start: vi.fn(),
    watch: vi.fn(),
    question: vi.fn(),
    answer: vi.fn(),
    rewindPlan: vi.fn(),
    rewind: vi.fn(),
    picture: vi.fn(),
    sessions: vi.fn(),
    sessionPicture: vi.fn(),
    settings: vi.fn(),
    change: vi.fn(),
    continue: vi.fn(),
    mark: vi.fn(),
    switchBack: vi.fn(),
    search: vi.fn(),
    memoryUndo: vi.fn(),
    memoryKeep: vi.fn(),
    declineMemoryOffer: vi.fn(),
  };
  const logged: unknown[] = [];
  const sendFails = { on: false };
  /** The server's word on each link; a link it does not list was deleted there. Null: the server could not be asked. */
  const server: { status: Record<string, string> | null; asked: string[][]; fail: boolean; wait: Promise<void> | null } = {
    status: { [link.linkId]: 'active', [other.linkId]: 'active' },
    asked: [],
    fail: false,
    wait: null,
  };
  const forgotten: [string, string][] = [];
  const used: string[] = [];
  const dropped: string[][] = [];
  const plan = { allowed: true, asked: 0 };
  const wrote: string[] = [];
  /** `now` moves forward only; `wallBack` is how far the computer's clock was set back. */
  const clock = { now: 1, wallBack: 0 };
  const deps: HostLinksDeps = {
    pairingAllowed: async () => {
      plan.asked += 1;
      return plan.allowed;
    },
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
      remove: async (account, linkId) => {
        forgotten.push([account, linkId]);
        stored[account] = (stored[account] ?? []).filter((l) => l.linkId !== linkId);
      },
    },
    serverStatus: async (linkIds) => {
      server.asked.push([...linkIds]);
      await server.wait;
      if (server.fail) throw new Error('offline');
      if (server.status === null) return null;
      return new Map(linkIds.filter((id) => id in server.status!).map((id) => [id, server.status![id]!]));
    },
    used: (linkId) => used.push(linkId),
    wrote: (chatId) => wrote.push(chatId),
    onDropped: (ids) => dropped.push([...ids]),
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
    scheduled: { list: vi.fn(), setPaused: vi.fn(), runNow: vi.fn() },
    log: (entry) => logged.push(entry),
    now: () => clock.now - clock.wallBack,
    clock: () => clock.now,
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
  return { links, link, other, phoneKey, stored, relays, state, chats, logged, running, listed, gate, failList, sendFails, relayOf, connect, ask, server, forgotten, used, dropped, plan, clock, wrote };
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

  it("serves a notification's lookup on its own lane beside the phone app's session, which stays open", async () => {
    const w = world();
    await w.links.sync();
    const app = await w.connect();
    const relay = app.relay;
    const lane = (frame: Buffer) => Buffer.concat([Buffer.from([LOOKUP_LANE]), frame]);
    const lookup = new RemotePhone(w.link, w.phoneKey);
    relay.onFrame(lane(lookup.hello()));
    await vi.waitFor(() => expect(relay.sent.length).toBeGreaterThan(0));
    const [reply] = relay.sent.splice(0);
    expect(reply![0]).toBe(LOOKUP_LANE);
    lookup.answer(reply!.subarray(1));
    vi.mocked(w.chats.question).mockResolvedValue(null);
    relay.onFrame(lane(lookup.request('question.get', { requestId: 'q-1' }, 'g').frames[0]!));
    await vi.waitFor(() => expect(relay.sent.length).toBeGreaterThan(0));
    const out = relay.sent.splice(0);
    expect(out.every((f) => f[0] === LOOKUP_LANE)).toBe(true);
    expect(lookup.read(out.map((f) => f.subarray(1)))).toEqual([{ v: 1, re: 'g', ok: false, error: { code: 'already_answered', message: 'Already answered.' } }]);
    expect(await w.ask(app)).toEqual([expect.objectContaining({ ok: true, result: { chats: [], needsYou: [] } })]);
    relay.onFrame(lane(lookup.request('chats.list', undefined, 'l').frames[0]!));
    await vi.waitFor(() => expect(relay.sent.length).toBeGreaterThan(0));
    expect(lookup.read(relay.sent.splice(0).map((f) => f.subarray(1)))).toMatchObject([{ re: 'l', ok: false, error: { code: 'refused' } }]);

    relay.onState('waiting', 'closed 1006');
    relay.onFrame(lane(lookup.request('question.get', { requestId: 'q-1' }, 'after').frames[0]!));
    await new Promise((r) => setTimeout(r, 20));
    expect(relay.sent).toEqual([]);
  });

  it("says which chat a paired phone's message reached", async () => {
    const w = world();
    await w.links.sync();
    const app = await w.connect();
    app.relay.onFrame(app.phone.request('chat.send', { chatId: 'c1', text: 'hi' }).frames[0]!);
    await vi.waitFor(() => expect(w.wrote).toEqual(['c1']));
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

describe('a phone removed from the account', () => {
  it('is dropped with its keys, and its link closed, once the server says it was removed', async () => {
    const w = world();
    await w.links.sync();
    w.server.status![w.link.linkId] = 'removed';
    await w.links.sync();
    expect(w.forgotten).toEqual([['user-a', w.link.linkId]]);
    expect(w.running()).toEqual([w.other.linkId]);
    expect(w.dropped).toEqual([[w.link.linkId]]);
    expect(w.server.asked.at(-1)!.sort()).toEqual([w.link.linkId, w.other.linkId].sort());
  });

  it('is dropped before its link is ever opened when it was removed while this computer was off', async () => {
    const w = world();
    w.server.status![w.other.linkId] = 'removed';
    delete w.server.status![w.link.linkId];
    await w.links.sync();
    expect(w.forgotten.map(([, id]) => id).sort()).toEqual([w.link.linkId, w.other.linkId].sort());
    expect(w.relays).toHaveLength(0);
  });

  it("keeps every link when the server cannot say, or still pairs it, and asks nothing with no links kept", async () => {
    const w = world();
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    w.server.fail = true;
    await w.links.sync();
    expect(w.running()).toHaveLength(2);
    w.server.fail = false;
    w.server.status = null;
    await w.links.sync();
    w.server.status = { [w.link.linkId]: 'pending', [w.other.linkId]: 'active' };
    await w.links.sync();
    expect(w.forgotten).toEqual([]);
    expect(w.dropped).toEqual([]);
    expect(w.running()).toHaveLength(2);
    expect(warn).toHaveBeenCalledWith('[remote] could not ask which paired phones were removed', { name: 'Error' });
    warn.mockRestore();
    w.state.account = 'user-b';
    const before = w.server.asked.length;
    await w.links.sync();
    expect(w.server.asked).toHaveLength(before);
  });

  it('asks the server again when the relay says the link was removed, and drops it when the server agrees', async () => {
    const w = world();
    await w.links.sync();
    w.server.status![w.link.linkId] = 'removed';
    w.relayOf(w.link.linkId).onState('stopped', 'link');
    await vi.waitFor(() => expect(w.forgotten).toEqual([['user-a', w.link.linkId]]));
    expect(w.dropped).toEqual([[w.link.linkId]]);
  });

  it('keeps the keys of a link the relay closed when the server still has it, and does not open it again this run', async () => {
    const w = world();
    await w.links.sync();
    const asked = w.server.asked.length;
    w.relayOf(w.link.linkId).onState('stopped', 'link');
    await vi.waitFor(() => expect(w.server.asked.length).toBe(asked + 1));
    await w.links.sync();
    expect(w.forgotten).toEqual([]);
    expect(w.running()).toEqual([w.other.linkId]);
  });

  it('serves nothing for an account that signed out while the server was asked', async () => {
    const w = world();
    let release!: () => void;
    w.server.wait = new Promise<void>((r) => (release = r));
    w.server.status![w.link.linkId] = 'removed';
    const syncing = w.links.sync();
    await vi.waitFor(() => expect(w.server.asked).toHaveLength(1));
    w.state.account = null;
    release();
    await syncing;
    expect(w.relays).toHaveLength(0);
    expect(w.forgotten).toEqual([]);
  });
});

describe('when a paired phone was last used', () => {
  it('is told when the phone opens a session and with each request, for that link only', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    expect(w.used).toEqual([w.link.linkId]);
    await w.ask(c);
    expect(w.used).toEqual([w.link.linkId, w.link.linkId]);
  });

  it('is not told for a hello that does not check out', async () => {
    const w = world();
    await w.links.sync();
    w.relayOf(w.link.linkId).onFrame(Buffer.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 7]));
    await new Promise((r) => setTimeout(r, 10));
    expect(w.used).toEqual([]);
  });
});

describe("the account's plan on the host's links", () => {
  const MINUTE = 60_000;

  it('stops serving every pairing when the plan lapses, keeps them all, and serves them again on renewal', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    expect(await w.ask(c)).toMatchObject([{ ok: true }]);
    w.plan.allowed = false;
    w.clock.now += MINUTE;
    expect(await w.ask(c)).toMatchObject([{ ok: false, error: { code: 'plan_needed' } }]);
    expect(w.running()).toEqual([w.link.linkId, w.other.linkId].sort());
    expect(w.forgotten).toEqual([]);
    w.plan.allowed = true;
    w.clock.now += MINUTE;
    expect(await w.ask(c)).toMatchObject([{ ok: true }]);
  });

  it('names the host ids its phones know it by, once each, and none signed out or with the plan lapsed', async () => {
    const w = world();
    expect(w.links.hostIds()).toEqual([]);
    await w.links.sync();
    expect(w.links.hostIds()).toEqual([w.link.hostId]);
    const c = await w.connect();
    w.plan.allowed = false;
    w.clock.now += MINUTE;
    await w.ask(c);
    expect(w.links.hostIds()).toEqual([]);
    w.plan.allowed = true;
    w.clock.now += MINUTE;
    await w.ask(c);
    expect(w.links.hostIds()).toEqual([w.link.hostId]);
    w.state.account = null;
    await w.links.sync();
    expect(w.links.hostIds()).toEqual([]);
  });

  it("asks the plan again after a minute on its own clock, though the computer's clock was set back", async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    await w.ask(c);
    w.clock.wallBack = 60 * MINUTE;
    w.clock.now += MINUTE;
    await w.ask(c);
    expect(w.plan.asked).toBe(2);
  });

  it('asks the plan at most once a minute for all its links', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    await w.ask(c);
    await w.ask(c);
    expect(w.plan.asked).toBe(1);
  });

  it('ends the watches of every session once it finds the plan lapsed', async () => {
    const w = world();
    const stop = vi.fn();
    vi.mocked(w.chats.watch).mockResolvedValue({ events: [], listen: () => {}, stop });
    await w.links.sync();
    const c = await w.connect();
    c.relay.onFrame(c.phone.request('chat.watch', { chatId: 'c1', from: 0 }).frames[0]);
    await vi.waitFor(() => expect(c.relay.sent.length).toBeGreaterThan(0));
    expect(c.phone.read(c.relay.sent.splice(0))).toMatchObject([{ ok: true }]);
    w.plan.allowed = false;
    w.clock.now += MINUTE;
    await w.ask(c);
    expect(stop).toHaveBeenCalled();
  });

  it('asks again at once when the relay refuses the plan, and when the account changes', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    await w.ask(c);
    w.plan.allowed = false;
    c.relay.onState('waiting', 'plan');
    const again = await w.connect();
    expect(await w.ask(again)).toMatchObject([{ ok: false, error: { code: 'plan_needed' } }]);
    expect(w.plan.asked).toBe(2);
    w.plan.allowed = true;
    w.state.account = 'user-b';
    await w.links.sync();
    w.state.account = 'user-a';
    await w.links.sync();
    const back = await w.connect();
    expect(await w.ask(back)).toMatchObject([{ ok: true }]);
    expect(w.plan.asked).toBe(3);
  });

  it('keeps its last answer when the relay drops for any other reason', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    await w.ask(c);
    c.relay.onState('waiting');
    c.relay.onState('connecting');
    const again = await w.connect();
    await w.ask(again);
    expect(w.plan.asked).toBe(1);
  });

  it('tells no session that chats or the host changed while the plan is lapsed', async () => {
    const w = world();
    w.plan.allowed = false;
    await w.links.sync();
    const c = await w.connect();
    await w.ask(c);
    w.links.changed();
    w.links.hostChanged();
    expect(c.relay.sent).toEqual([]);
  });
});

describe('the host telling its paired phones it changed', () => {
  it('tells every open session the host changed', async () => {
    const w = world();
    await w.links.sync();
    const c = await w.connect();
    w.links.hostChanged();
    expect(c.phone.read(c.relay.sent.splice(0))).toEqual([{ v: 1, t: 'host.changed' }]);
  });
});
