// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { LinkRecord } from '../../pairing/host-pairing.js';
import { RelayLink, type RelaySocketEvents } from '../../relay/relay-link.js';
import { relayTokens } from '../../relay/relay-token.js';
import { createHostLinks } from '../host-links.js';
import type { RemoteChats } from '../remote-chats.js';
import type { RemoteScheduled } from '../remote-scheduled.js';
import { pairedLink } from './remote-phone.js';

/** A relay token as the server signs it: `links` lists the link only while the pairing is live. */
function serverToken(link: LinkRecord, live: boolean): string {
  const claims = { u: 'user-a', l: link.linkId, scope: 'relay', iat: 1, exp: 301, pairing_allowed: true, links: live ? [{ id: link.linkId, host_id: link.hostId }] : [] };
  return `${Buffer.from(JSON.stringify(claims)).toString('base64url')}.${'A'.repeat(86)}`;
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(new Date('2026-12-16T12:00:00Z'));
});

afterEach(() => {
  vi.useRealTimers();
});

describe('a phone removed from another device while its link stays open', () => {
  it('is dropped here with its keys within one refresh, though the relay never says so', async () => {
    const { link } = pairedLink();
    const server = { status: 'active' };
    const kept: LinkRecord[] = [link];
    const forgotten: string[] = [];
    const sockets: { events: RelaySocketEvents; sent: (Uint8Array | string)[]; closedWith: number | null }[] = [];
    const mint = relayTokens({
      signedIn: () => true,
      rpc: async () => ({ data: { token: serverToken(link, server.status === 'active') }, error: null }),
    });
    const links = createHostLinks({
      account: () => 'user-a',
      links: {
        list: async () => [...kept],
        remove: async (_account, linkId) => {
          forgotten.push(linkId);
          kept.splice(0, kept.length, ...kept.filter((l) => l.linkId !== linkId));
        },
      },
      serverStatus: async (ids) => new Map(ids.map((id) => [id, server.status])),
      openRelay: ({ linkId, events }) =>
        new RelayLink({
          url: `ws://relay.test/v1/relay/link?host=${link.hostId}&link=${linkId}&role=host`,
          getToken: () => mint(linkId),
          // A relay that keeps the link open and forwards, and never sends `session`, `busy` or 4404.
          openSocket: (_url, _headers, socketEvents) => {
            const s = { events: socketEvents, sent: [] as (Uint8Array | string)[], closedWith: null as number | null };
            sockets.push(s);
            queueMicrotask(() => socketEvents.onOpen());
            return { send: (d) => void s.sent.push(d), close: (code) => void (s.closedWith = code ?? 1000), terminate: () => void (s.closedWith = 1006) };
          },
          onFrame: events.onFrame,
          onState: events.onState,
          silenceMs: 3_600_000,
        }),
      pairingAllowed: async () => true,
      chats: {} as RemoteChats,
      scheduled: {} as RemoteScheduled,
      log: () => {},
      now: () => Date.now(),
    });
    await links.sync();
    await vi.advanceTimersByTimeAsync(0);
    expect(sockets).toHaveLength(1);

    server.status = 'removed';
    await vi.advanceTimersByTimeAsync(3 * 60_000);
    await vi.waitFor(() => expect(forgotten).toEqual([link.linkId]));
    expect(sockets[0]!.closedWith).toBe(1000);
    expect(sockets[0]!.sent).toEqual([]);
    await vi.advanceTimersByTimeAsync(10 * 60_000);
    expect(sockets).toHaveLength(1);
    links.stop();
  });
});
