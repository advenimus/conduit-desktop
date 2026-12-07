// @vitest-environment node
import crypto from 'node:crypto';
import { describe, expect, it } from 'vitest';
import {
  confirmMessage,
  decodeOffer,
  deviceNameFrom,
  encodeOffer,
  formatCode,
  hostHello,
  linkPrologue,
  pairingCode,
  pairingPrologue,
  parseLinkMessage,
  phoneHello,
  idBytes,
  idFromBytes,
  linkedMessage,
} from '../pairing-protocol.js';
import { conduit, hex } from './vectors.js';

const PAIRING_ID = 'b5167af0-efd6-14b5-077d-48c0e21904a6';
const HOST_ID = '0b9e4c52-6f0a-4f43-9d55-1e0c5a0f7c11';

describe('the short code both sides show', () => {
  it('is the vector code for each session, from the handshake hash alone', () => {
    expect(pairingCode(hex(conduit[0].handshake_hash!))).toBe('588946');
    expect(pairingCode(hex(conduit[1].handshake_hash!))).toBe('559624');
  });

  it('keeps leading zeros and differs when the hash differs by one bit', () => {
    const hash = Buffer.alloc(32);
    expect(pairingCode(hash)).toMatch(/^\d{6}$/);
    const flipped = Buffer.from(hash);
    flipped[31] ^= 1;
    expect(pairingCode(flipped)).not.toBe(pairingCode(hash));
    expect(() => pairingCode(Buffer.alloc(31))).toThrow(/32 bytes/);
  });

  it('pads a small number with zeros to six digits', () => {
    expect(pairingCode(hex('032661d73079f358abc6744c3184108be079ff0598e9bbc5d89388e121ca451b'))).toBe('000772');
  });

  it('shows as two groups of three digits', () => {
    expect(formatCode('041827')).toBe('041 827');
  });
});

describe('the prologues bind a handshake to its pairing or link', () => {
  it('are the vector prologues', () => {
    expect(pairingPrologue(PAIRING_ID).toString('hex')).toBe(conduit[0].init_prologue);
    expect(linkPrologue('82da6d77-680c-573a-b61a-43a3d5e9c88c').toString('hex')).toBe(conduit[1].init_prologue);
  });

  it('take only lowercase or uppercase UUIDs', () => {
    expect(idFromBytes(idBytes(PAIRING_ID.toUpperCase()))).toBe(PAIRING_ID);
    expect(() => idBytes('not-a-uuid')).toThrow(/UUID/);
    expect(() => idBytes(`x${PAIRING_ID}`)).toThrow(/UUID/);
    expect(() => idBytes(`${PAIRING_ID}0`)).toThrow(/UUID/);
    expect(() => idFromBytes(Buffer.alloc(15))).toThrow(/16 bytes/);
  });
});

describe('the QR code contents', () => {
  const offer = {
    pairingId: PAIRING_ID,
    hostId: HOST_ID,
    hostLinkPublic: hex('c57108c49cdff889ccf0cb1186e609b0dff30db57ef0112ce1a1016140c45b5b'),
    secret: hex('6ce46017d591ff0df848be1615876e459f142293f6b95724f308e86d7030f624'),
    expiresAt: Date.parse('2026-12-03T12:05:00.000Z'),
  };

  it('round-trip and start with the version prefix', () => {
    const text = encodeOffer(offer);
    expect(text.startsWith('conduit-pair-v1:')).toBe(true);
    expect(text).toMatch(/^conduit-pair-v1:[A-Za-z0-9_-]{139}$/);
    expect(decodeOffer(text)).toEqual(offer);
  });

  it('lay the bytes out as pairing id, host id, host key, secret, expiry', () => {
    const raw = Buffer.from(encodeOffer(offer).slice('conduit-pair-v1:'.length), 'base64url');
    expect(raw.toString('hex')).toBe(
      'b5167af0efd614b5077d48c0e21904a6' + '0b9e4c526f0a4f439d551e0c5a0f7c11' +
        'c57108c49cdff889ccf0cb1186e609b0dff30db57ef0112ce1a1016140c45b5b' +
        '6ce46017d591ff0df848be1615876e459f142293f6b95724f308e86d7030f624' + '000001a23bcb29e0',
    );
  });

  it('refuse another prefix, a wrong length, or a key that is not 32 bytes', () => {
    const text = encodeOffer(offer);
    expect(() => decodeOffer(text.replace('v1', 'v2'))).toThrow(/not a Conduit pairing code/);
    expect(() => decodeOffer(text.slice(0, -4))).toThrow(/not a Conduit pairing code/);
    expect(() => encodeOffer({ ...offer, secret: Buffer.alloc(31) })).toThrow(/32 bytes/);
    expect(() => encodeOffer({ ...offer, hostLinkPublic: Buffer.alloc(33) })).toThrow(/32 bytes/);
  });
});

describe('the messages on the pairing link', () => {
  it('match the vector bytes', () => {
    expect(phoneHello('Test iPhone').toString('hex')).toBe(conduit[0].messages[0].payload);
    expect(hostHello('Test Mac').toString('hex')).toBe(conduit[0].messages[1].payload);
    expect(linkedMessage('82da6d77-680c-573a-b61a-43a3d5e9c88c', hex('9d2e1dde4136df19d5b4c3e7a64c11ebf26d67063e6ba6bee712fe85991df0a5')).toString('hex'))
      .toBe(conduit[0].messages[3].payload);
    expect(parseLinkMessage(hex(conduit[0].messages[2].payload))).toEqual({ t: 'confirm', approvalKey: null });
  });

  it('carry the phone’s approval key in its confirm, as 130 lowercase hex digits, and read it back', () => {
    const key = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
    expect(confirmMessage(key).toString()).toBe(`{"t":"confirm","approvalKey":"${key.toString('hex')}"}`);
    expect(confirmMessage().toString()).toBe('{"t":"confirm"}');
    expect(parseLinkMessage(confirmMessage(key))).toEqual({ t: 'confirm', approvalKey: key });
    expect(() => confirmMessage(key.subarray(1))).toThrow(/approval key/);
  });

  it('refuse a confirm whose approval key is not a P-256 point in lowercase hex', () => {
    const key = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
    const offCurve = Buffer.from(key);
    offCurve[64] ^= 1;
    for (const bad of [key.toString('hex').toUpperCase(), key.toString('hex').slice(2), `${key.toString('hex')}00`, offCurve.toString('hex'), 'zz', 42, null, ['x']]) {
      expect(parseLinkMessage(Buffer.from(JSON.stringify({ t: 'confirm', approvalKey: bad }))), JSON.stringify(bad)).toBeNull();
    }
  });

  it('read a confirm, a cancel and a linked message, and nothing else', () => {
    expect(parseLinkMessage(Buffer.from('{"t":"cancel"}'))).toEqual({ t: 'cancel' });
    expect(parseLinkMessage(Buffer.from('{"t":"confirm"}'))).toEqual({ t: 'confirm', approvalKey: null });
    expect(parseLinkMessage(hex(conduit[0].messages[3].payload))).toEqual({
      t: 'linked',
      linkId: '82da6d77-680c-573a-b61a-43a3d5e9c88c',
      linkSecret: hex('9d2e1dde4136df19d5b4c3e7a64c11ebf26d67063e6ba6bee712fe85991df0a5'),
    });
    const secret = '9d2e1dde4136df19d5b4c3e7a64c11ebf26d67063e6ba6bee712fe85991df0a5';
    const id = '82da6d77680c573ab61a43a3d5e9c88c';
    for (const bad of [
      { t: 'linked', linkId: [id], linkSecret: secret },
      { t: 'linked', linkId: id, linkSecret: [secret] },
      { t: 'linked', linkId: `${id}0`, linkSecret: secret },
      { t: 'linked', linkId: `zz${id}`, linkSecret: secret },
      { t: 'linked', linkId: id, linkSecret: `${secret}0` },
      { t: 'linked', linkId: id, linkSecret: `zz${secret}` },
    ]) {
      expect(parseLinkMessage(Buffer.from(JSON.stringify(bad))), JSON.stringify(bad)).toBeNull();
    }
    for (const bad of ['', 'nope', '[]', 'null', '{"t":"reveal"}', '{"t":"linked","linkId":"x","linkSecret":"00"}', '{"t":"linked","linkId":"82da6d77680c573ab61a43a3d5e9c88c","linkSecret":"zz"}']) {
      expect(parseLinkMessage(Buffer.from(bad)), bad).toBeNull();
    }
  });

  it('read a device name as a short plain label, whatever the other side sent', () => {
    expect(deviceNameFrom(phoneHello("Sam's iPhone"), 'device')).toBe("Sam's iPhone");
    expect(deviceNameFrom(Buffer.from('{"device":"  A\\u0000B\\nC  "}'), 'device')).toBe('A B C');
    expect(deviceNameFrom(Buffer.from('{"device":"Sam  \\t iPhone"}'), 'device')).toBe('Sam iPhone');
    expect(deviceNameFrom(Buffer.from(JSON.stringify({ device: 'x'.repeat(200) })), 'device')).toHaveLength(64);
    expect(deviceNameFrom(Buffer.from('{"device":7}'), 'device')).toBeNull();
    expect(deviceNameFrom(Buffer.from('{"device":"   "}'), 'device')).toBeNull();
    expect(deviceNameFrom(Buffer.from('garbage'), 'device')).toBeNull();
    expect(deviceNameFrom(hostHello('Mac'), 'host')).toBe('Mac');
  });
});

