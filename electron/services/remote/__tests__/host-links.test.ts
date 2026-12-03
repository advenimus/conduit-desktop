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
  const relays: FakeRelay[] = [];
  const state = { account: 'user-a' as string | null };
  const chats: RemoteChats = {
    info: vi.fn(),
    list: vi.fn(async () => ({ chats: [], needsYou: [] })),
    read: vi.fn(),
    send: vi.fn(),
    start: vi.fn(),
    watch: vi.fn(),
  };
  const logged: unknown[] = [];
  const deps: HostLinksDeps = {
    account: () => state.account,
    links: { list: async (account) => stored[account] ?? [] },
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
  return { links, link, other, phoneKey, stored, relays, state, chats, logged, running };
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

  it('closes everything on stop', async () => {
    const w = world();
    await w.links.sync();
    w.links.stop();
    expect(w.running()).toEqual([]);
  });
});
