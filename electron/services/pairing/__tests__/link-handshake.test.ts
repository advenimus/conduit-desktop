// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { answerLinkHello } from '../link-handshake.js';
import { openFrame, parseFrame, sealFrame } from '../link-frame.js';
import { generateKeyPair } from '../noise.js';
import type { LinkRecord } from '../host-pairing.js';
import { reconnectHello } from './phone.js';

const host = generateKeyPair();
const phoneKey = generateKeyPair();
const record: LinkRecord = {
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
const phoneSide = { linkId: record.linkId, hostPublic: host.publicKey, secret: record.linkSecret };

describe('a paired phone coming back on its link', () => {
  it('gets fresh session keys each time, and both sides agree', () => {
    const sessions = [0, 1].map(() => {
      const { hs, frame } = reconnectHello(phoneSide, phoneKey);
      const answer = answerLinkHello(record, frame);
      if (!answer) throw new Error('refused');
      hs.readMessage(parseFrame(answer.reply).body);
      const phone = hs.split();
      expect(phone.handshakeHash.equals(answer.transport.handshakeHash)).toBe(true);
      expect(openFrame(answer.transport.receive, sealFrame(phone.send, Buffer.from('hi'))).toString()).toBe('hi');
      return { phone, host: answer.transport };
    });
    expect(sessions[0].host.handshakeHash.equals(sessions[1].host.handshakeHash)).toBe(false);
    expect(() => openFrame(sessions[1].host.receive, sealFrame(sessions[0].phone.send, Buffer.from('old')))).toThrow();
  });

  it('refuses a phone key other than the paired one, even with the right secret', () => {
    expect(answerLinkHello(record, reconnectHello(phoneSide, generateKeyPair()).frame)).toBeNull();
  });

  it('refuses the wrong link secret, another link id, and a frame that is not a first handshake message', () => {
    expect(answerLinkHello(record, reconnectHello({ ...phoneSide, secret: Buffer.alloc(32, 8) }, phoneKey).frame)).toBeNull();
    expect(answerLinkHello(record, reconnectHello({ ...phoneSide, linkId: '92da6d77-680c-573a-b61a-43a3d5e9c88c' }, phoneKey).frame)).toBeNull();
    const { frame } = reconnectHello(phoneSide, phoneKey);
    const asTransport = Buffer.from(frame);
    asTransport[0] = 3;
    expect(answerLinkHello(record, asTransport)).toBeNull();
    expect(answerLinkHello(record, Buffer.alloc(4))).toBeNull();
  });

  it('answers a replayed first message with a session the replayer cannot use', () => {
    const { hs, frame } = reconnectHello(phoneSide, phoneKey);
    const real = answerLinkHello(record, frame)!;
    hs.readMessage(parseFrame(real.reply).body);
    const replayed = answerLinkHello(record, frame)!;
    expect(replayed.transport.handshakeHash.equals(real.transport.handshakeHash)).toBe(false);
    expect(() => openFrame(replayed.transport.receive, sealFrame(hs.split().send, Buffer.from('x')))).toThrow();
  });
});
