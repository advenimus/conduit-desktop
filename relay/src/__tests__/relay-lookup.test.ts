// @vitest-environment node
import { createPrivateKey, generateKeyPairSync, randomUUID, sign, type KeyObject } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import vector from '../__vectors__/lookup-credential.json' with { type: 'json' };
import { lookupKey } from '../lookup-credential.ts';
import { ids, setUp, sleep } from './relay-fixture.ts';
import { isOpen, mustOpen, openLink, type Opened, type Refused } from './relay-client.ts';

const LANE = 0x80;
const PRIVATE = createPrivateKey({ key: Buffer.from(vector.private_key_pkcs8_base64, 'base64'), format: 'der', type: 'pkcs8' });
const KEY = lookupKey(vector.public_key)!;

function credential(c: { user: string; host: string; link: string }, { expiresInSeconds = 600, key = PRIVATE }: { expiresInSeconds?: number; key?: KeyObject } = {}): string {
  const claims = { u: c.user, h: c.host, l: c.link, exp: Math.floor(Date.now() / 1000) + expiresInSeconds };
  const payload = Buffer.from(JSON.stringify(claims)).toString('base64url');
  return `${payload}.${sign(null, Buffer.from(`conduit-lookup-v1.${payload}`), key).toString('base64url')}`;
}

const statusOf = async (r: Promise<Opened | Refused>) => {
  const got = await r;
  if (isOpen(got)) {
    got.socket.close();
    return 'open';
  }
  return got.status;
};

const within = <T>(p: Promise<T>, ms = 2_000) => Promise.race([p, new Promise<'still open'>((r) => setTimeout(() => r('still open'), ms))]);

async function linkWithHostAndRemote(overrides = {}) {
  const fx = await setUp({ lookupKey: KEY, ...overrides });
  const c = ids();
  const jwt = fx.appwrite.user(c.user, { links: [{ id: c.link, host_id: c.host }] });
  const host = await mustOpen(fx.base, { jwt, host: c.host, link: c.link, role: 'host' });
  const remote = await mustOpen(fx.base, { jwt, host: c.host, link: c.link, role: 'remote' });
  return { ...fx, user: c.user, hostId: c.host, link: c.link, jwt, host, remote };
}

describe('a lookup on a link', () => {
  it("talks to the host on its own lane and never replaces the remote's socket", async () => {
    const { base, hostId, link, user, host, remote, appwrite } = await linkWithHostAndRemote();
    const calls = appwrite.requests;
    const lookup = await mustOpen(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' });
    expect(await lookup.nextControl('peer')).toEqual({ type: 'peer', state: 'up' });
    expect(appwrite.requests).toBe(calls);

    lookup.socket.send(Buffer.from([1, 0, 0, 0, 0, 0, 0, 0, 0, 42]));
    expect([...(await host.nextFrame())]).toEqual([LANE, 1, 0, 0, 0, 0, 0, 0, 0, 0, 42]);
    host.socket.send(Buffer.from([LANE, 2, 7]));
    expect([...(await lookup.nextFrame())]).toEqual([2, 7]);

    remote.socket.send(Buffer.from([3, 1]));
    expect([...(await host.nextFrame())]).toEqual([3, 1]);
    host.socket.send(Buffer.from([3, 2]));
    expect([...(await remote.nextFrame())]).toEqual([3, 2]);
    expect(remote.frames).toHaveLength(1);
    expect(await within(remote.closed, 200)).toBe('still open');
    expect(host.controls.filter((m) => m.type === 'peer')).toEqual([{ type: 'peer', state: 'up' }]);
    lookup.socket.close();
  });

  it('is refused with 409 while the host is not on the link', async () => {
    const fx = await setUp({ lookupKey: KEY });
    const c = ids();
    fx.appwrite.user(c.user, { links: [{ id: c.link, host_id: c.host }] });
    expect(await statusOf(openLink(fx.base, { jwt: credential(c), host: c.host, link: c.link, role: 'lookup' }))).toBe(409);
  });

  it('is refused with 401 for a credential of another link or host, run out, signed by another key, or missing', async () => {
    const { base, hostId: host, link, user } = await linkWithHostAndRemote();
    const open = (jwt: string | undefined, target = { host, link }) => statusOf(openLink(base, { jwt, ...target, role: 'lookup' }));
    expect(await open(credential({ user, host, link: randomUUID() }))).toBe(401);
    expect(await open(credential({ user, host: randomUUID(), link }))).toBe(401);
    expect(await open(credential({ user: randomUUID(), host, link }))).toBe(409);
    expect(await open(credential({ user, host, link }, { expiresInSeconds: -1 }))).toBe(401);
    expect(await open(credential({ user, host, link }, { key: generateKeyPairSync('ed25519').privateKey }))).toBe(401);
    expect(await open(undefined)).toBe(401);
    expect(await open('not.a-credential')).toBe(401);
  });

  it('is refused with 401 on a relay without a lookup key', async () => {
    const { base, hostId: host, link, user } = await linkWithHostAndRemote({ lookupKey: null });
    expect(await statusOf(openLink(base, { jwt: credential({ user, host, link }), host, link, role: 'lookup' }))).toBe(401);
  });

  it('is refused with 404 on a link the relay cut as removed, and cut with the link', async () => {
    const { base, http, hostId, link, user, jwt, appwrite } = await linkWithHostAndRemote();
    const lookup = await mustOpen(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' });
    appwrite.links.set(user, []);
    expect((await fetch(`${http}/revoke?link=${link}`, { method: 'POST', headers: { authorization: `Bearer ${jwt}` } })).status).toBe(204);
    expect(await within(lookup.closed)).toMatchObject({ code: 4404 });
    expect(await statusOf(openLink(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' }))).toBe(404);
  });

  it('ends when the host leaves, and after its longest life', async () => {
    const { base, hostId, link, user, host } = await linkWithHostAndRemote({ lookupMaxMs: 300 });
    const first = await mustOpen(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' });
    expect(await within(first.closed)).toMatchObject({ code: 1000 });
    const second = await mustOpen(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' });
    host.socket.close();
    expect(await within(second.closed, 250)).toMatchObject({ code: 1000, reason: 'host left' });
  });

  it('is closed for any text message, and for a frame larger than a link frame', async () => {
    const { base, hostId, link, user, host } = await linkWithHostAndRemote();
    const talker = await mustOpen(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' });
    talker.socket.send(JSON.stringify({ type: 'refresh', jwt: 'x' }));
    expect(await within(talker.closed)).toMatchObject({ code: 1008 });

    const big = await mustOpen(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' });
    host.socket.send(Buffer.concat([Buffer.from([LANE]), Buffer.alloc(65_544, 3)]));
    expect((await big.nextFrame()).length).toBe(65_544);
    big.socket.send(Buffer.alloc(65_545, 3));
    expect(await within(big.closed)).toMatchObject({ code: 1009 });
  });

  it("closes the remote for a frame one byte over a link frame, though the host's lane frames may carry the lane byte", async () => {
    const { remote } = await linkWithHostAndRemote();
    remote.socket.send(Buffer.alloc(65_545, 3));
    expect(await within(remote.closed)).toMatchObject({ code: 1009 });
  });

  it("counts against the user's sockets", async () => {
    const { base, hostId, link, user } = await linkWithHostAndRemote({ maxSocketsPerUser: 2 });
    expect(await statusOf(openLink(base, { jwt: credential({ user, host: hostId, link }), host: hostId, link, role: 'lookup' }))).toBe(429);
    await sleep(0);
  });
});
