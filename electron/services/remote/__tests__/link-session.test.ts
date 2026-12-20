// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { openFrame, parseFrame, sealFrame } from '../../pairing/link-frame.js';
import { generateKeyPair, type Transport } from '../../pairing/noise.js';
import type { LinkRecord } from '../../pairing/host-pairing.js';
import { reconnectHello } from '../../pairing/__tests__/phone.js';
import { encodeMessage } from '../remote-wire.js';
import { LinkSession } from '../link-session.js';

const host = generateKeyPair();
const phoneKey = generateKeyPair();
const link: LinkRecord = {
  linkId: '82da6d77-680c-573a-b61a-43a3d5e9c88c',
  hostId: '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11',
  hostPrivate: host.privateKey,
  hostPublic: host.publicKey,
  phonePublic: phoneKey.publicKey,
  linkSecret: Buffer.alloc(32, 9),
  remoteName: "Sam's iPhone",
  pairedAt: 0,
  approvalKey: null,
};
const phoneSide = { linkId: link.linkId, hostPublic: host.publicKey, secret: link.linkSecret };

function connect(session: LinkSession, key = phoneKey): Transport {
  const { hs, frame } = reconnectHello(phoneSide, key);
  const step = session.receive(frame);
  expect(step.opened).toBe(true);
  hs.readMessage(parseFrame(step.send[0]).body);
  return hs.split();
}

const request = (phone: Transport, message: object) => encodeMessage(message).map((p) => sealFrame(phone.send, p));

describe('a session on a paired phone link', () => {
  it('opens on the paired phone’s handshake and passes whole messages both ways', () => {
    const session = new LinkSession(link, 1_000_000);
    const phone = connect(session);
    expect(session.open).toBe(true);
    const [frame] = request(phone, { v: 1, id: 'r1', t: 'chats.list' });
    expect(session.receive(frame)).toEqual({ send: [], messages: [{ v: 1, id: 'r1', t: 'chats.list' }], opened: false, ended: false });
    const out = session.seal({ v: 1, re: 'r1', ok: true });
    expect(JSON.parse(openFrame(phone.receive, out[0]).toString())).toEqual({ v: 1, re: 'r1', ok: true });
  });

  it('joins a request sent in parts and splits a long answer', () => {
    const session = new LinkSession(link, 1_000_000);
    const phone = connect(session);
    const frames = request(phone, { v: 1, id: 'r2', t: 'chat.send', args: { text: 'x'.repeat(150_000) } });
    const steps = frames.map((f) => session.receive(f));
    expect(steps.flatMap((s) => s.messages)).toHaveLength(1);
    expect(session.seal({ v: 1, text: 'y'.repeat(150_000) }).length).toBeGreaterThan(1);
  });

  it('answers nothing and opens nothing for another phone key, the wrong secret, or a transport frame before a handshake', () => {
    const session = new LinkSession(link, 1_000_000);
    expect(session.receive(reconnectHello(phoneSide, generateKeyPair()).frame)).toEqual({ send: [], messages: [], opened: false, ended: false });
    expect(session.receive(reconnectHello({ ...phoneSide, secret: Buffer.alloc(32, 1) }, phoneKey).frame).send).toEqual([]);
    const stray = Buffer.concat([Buffer.from([3]), Buffer.alloc(8), Buffer.alloc(32)]);
    expect(session.receive(stray)).toEqual({ send: [], messages: [], opened: false, ended: false });
    expect(session.open).toBe(false);
    expect(session.seal({ v: 1 })).toEqual([]);
  });

  it('ends on a frame sent again, out of order, that does not open, or that breaks the message rules', () => {
    const replayed = new LinkSession(link, 1_000_000);
    const phone = connect(replayed);
    const [first] = request(phone, { v: 1, id: 'a', t: 'chats.list' });
    replayed.receive(first);
    expect(replayed.receive(first).ended).toBe(true);
    expect(replayed.open).toBe(false);

    const skipped = new LinkSession(link, 1_000_000);
    const phone2 = connect(skipped);
    request(phone2, { v: 1, id: 'a', t: 'x' });
    const [second] = request(phone2, { v: 1, id: 'b', t: 'x' });
    expect(skipped.receive(second)).toEqual({ send: [], messages: [], opened: false, ended: true });

    const garbled = new LinkSession(link, 1_000_000);
    const phone3 = connect(garbled);
    const [frame] = request(phone3, { v: 1, id: 'a', t: 'x' });
    frame[frame.length - 1] ^= 1;
    expect(garbled.receive(frame).ended).toBe(true);

    const notJson = new LinkSession(link, 1_000_000);
    const phone4 = connect(notJson);
    expect(notJson.receive(sealFrame(phone4.send, Buffer.from('hello'))).ended).toBe(true);

    const tooBig = new LinkSession(link, 1_000);
    const phone5 = connect(tooBig);
    expect(request(phone5, { text: 'x'.repeat(100_000) }).map((f) => tooBig.receive(f).ended)[0]).toBe(true);

    const wrongType = new LinkSession(link, 1_000_000);
    const phone6 = connect(wrongType);
    const asReply = Buffer.from(sealFrame(phone6.send, Buffer.from('{}')));
    asReply[0] = 2;
    expect(wrongType.receive(asReply).ended).toBe(true);
    expect(wrongType.receive(Buffer.alloc(3)).ended).toBe(false);
  });

  it('a new handshake from the paired phone replaces the session; the old one no longer opens', () => {
    const session = new LinkSession(link, 1_000_000);
    const old = connect(session);
    const fresh = connect(session);
    const [stale] = request(old, { v: 1, id: 'a', t: 'x' });
    expect(session.receive(stale).ended).toBe(true);
    const again = connect(session);
    const [ok] = request(again, { v: 1, id: 'b', t: 'x' });
    expect(session.receive(ok).messages).toHaveLength(1);
    expect(fresh).not.toBe(again);
  });

  it('keeps an open session when a handshake that does not check out arrives', () => {
    const session = new LinkSession(link, 1_000_000);
    const phone = connect(session);
    session.receive(reconnectHello(phoneSide, generateKeyPair()).frame);
    expect(session.open).toBe(true);
    const [frame] = request(phone, { v: 1, id: 'a', t: 'x' });
    expect(session.receive(frame).messages).toHaveLength(1);
  });

  it('ends when told, after which nothing is sealed or taken', () => {
    const session = new LinkSession(link, 1_000_000);
    const phone = connect(session);
    session.end();
    expect(session.open).toBe(false);
    expect(session.seal({ v: 1 })).toEqual([]);
    const [frame] = request(phone, { v: 1, id: 'a', t: 'x' });
    expect(session.receive(frame)).toEqual({ send: [], messages: [], opened: false, ended: false });
  });
});
