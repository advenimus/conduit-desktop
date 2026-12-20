// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { CipherState, generateKeyPair, HandshakeState, keyPairFromPrivate, NoiseError, type NoisePattern } from '../noise.js';
import { conduit, hex } from './vectors.js';

const prologue = Buffer.from('test');

describe('a cipher used wrongly', () => {
  it('takes only a 32-byte key, passes bytes through before it has one, and refuses a message shorter than its tag', () => {
    expect(() => new CipherState(Buffer.alloc(31))).toThrow(NoiseError);
    const empty = new CipherState();
    expect(empty.hasKey).toBe(false);
    expect(empty.encryptWithAd(Buffer.alloc(0), Buffer.from('plain')).toString()).toBe('plain');
    expect(empty.decryptWithAd(Buffer.alloc(0), Buffer.from('plain')).toString()).toBe('plain');
    const keyed = new CipherState(Buffer.alloc(32, 1));
    expect(keyed.hasKey).toBe(true);
    expect(() => keyed.decryptWithAd(Buffer.alloc(0), Buffer.alloc(15))).toThrow(/too short/);
    expect(keyed.nonce).toBe(0n);
  });
});

describe('a handshake used wrongly', () => {
  it('refuses a pattern it does not support', () => {
    expect(() => new HandshakeState({ pattern: 'NN' as NoisePattern, initiator: true, prologue })).toThrow(/unsupported pattern NN/);
  });

  it('refuses to start without a static key the pattern names in advance, on either side', () => {
    expect(() => new HandshakeState({ pattern: 'IK', initiator: true, prologue, s: generateKeyPair() })).toThrow(NoiseError);
    expect(() => new HandshakeState({ pattern: 'KK', initiator: false, prologue, rs: generateKeyPair().publicKey })).toThrow(NoiseError);
  });

  it('refuses to send its static key when it has none', () => {
    const hs = new HandshakeState({ pattern: 'IK', initiator: true, prologue, rs: generateKeyPair().publicKey });
    expect(() => hs.writeMessage()).toThrow(/no static key/);
  });

  it('refuses a missing or wrong-length pre-shared secret', () => {
    const responder = generateKeyPair();
    for (const psks of [[], [Buffer.alloc(31)]]) {
      const hs = new HandshakeState({ pattern: 'IKpsk1', initiator: true, prologue, s: generateKeyPair(), rs: responder.publicKey, psks });
      expect(() => hs.writeMessage()).toThrow(/pre-shared secret/);
    }
  });

  it('refuses messages too long to be Noise messages, and keeps the limit at 65,535 bytes', () => {
    const big = new HandshakeState({ pattern: 'XX', initiator: true, prologue, s: generateKeyPair() });
    expect(() => big.writeMessage(Buffer.alloc(65_535 - 31))).toThrow(/too long/);
    const fits = new HandshakeState({ pattern: 'XX', initiator: true, prologue, s: generateKeyPair() });
    expect(fits.writeMessage(Buffer.alloc(65_535 - 32))).toHaveLength(65_535);
    const reader = () => new HandshakeState({ pattern: 'XX', initiator: false, prologue, s: generateKeyPair() });
    expect(() => reader().readMessage(Buffer.alloc(65_536))).toThrow(/too long/);
    expect(reader().readMessage(Buffer.alloc(65_535, 9))).toHaveLength(65_535 - 32);
  });

  it('reads a message of exactly the needed length, and refuses one cut short', () => {
    const init = new HandshakeState({ pattern: 'XX', initiator: true, prologue, s: generateKeyPair() });
    const resp = new HandshakeState({ pattern: 'XX', initiator: false, prologue, s: generateKeyPair() });
    expect(resp.readMessage(init.writeMessage())).toHaveLength(0);
    const v = conduit[0];
    const host = new HandshakeState({ pattern: 'IKpsk1', initiator: false, prologue: hex(v.resp_prologue), s: keyPairFromPrivate(hex(v.resp_static!)), psks: [hex(v.resp_psks![0])] });
    expect(() => host.readMessage(hex(v.messages[0].ciphertext).subarray(0, 10))).toThrow(/too short/);
  });

  it('gives transport keys only once finished, and no further messages after', () => {
    const init = new HandshakeState({ pattern: 'XX', initiator: true, prologue, s: generateKeyPair() });
    const resp = new HandshakeState({ pattern: 'XX', initiator: false, prologue, s: generateKeyPair() });
    expect(() => init.split()).toThrow(/not finished/);
    resp.readMessage(init.writeMessage());
    init.readMessage(resp.writeMessage());
    resp.readMessage(init.writeMessage());
    expect(init.finished && resp.finished).toBe(true);
    expect(() => init.writeMessage()).toThrow(/already finished/);
  });
});
