// @vitest-environment node
// A failure here means the handshake drifted from Noise, not that a vector is wrong.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { dh, HandshakeState, keyPairFromPrivate, NoiseError } from '../noise.js';
import { conduit, hex, replay, upstream } from './vectors.js';

describe('the Noise handshake against the official vectors', () => {
  it('has all nine upstream vectors for 25519, AESGCM and SHA256', () => {
    expect(upstream.map((v) => v.protocol_name)).toHaveLength(9);
  });

  for (const [i, v] of upstream.entries()) {
    it(`reproduces ${v.protocol_name} (#${i}) byte for byte`, () => {
      const { init, resp } = replay(v);
      const hash = init.split().handshakeHash.toString('hex');
      expect(resp.split().handshakeHash.toString('hex')).toBe(hash);
      if (v.handshake_hash) expect(hash).toBe(v.handshake_hash);
    });
  }
});

describe('the Noise handshake against the Conduit pairing vector', () => {
  for (const v of conduit) {
    it(`reproduces the ${(v as unknown as { name: string }).name} session byte for byte`, () => {
      const { init, resp } = replay(v);
      expect(init.split().handshakeHash.toString('hex')).toBe(v.handshake_hash);
      expect(resp.split().remoteStatic?.equals(init.split().remoteStatic!)).toBe(false);
    });
  }

  it('knows the host key in the QR code from the host’s private key', () => {
    expect(keyPairFromPrivate(hex(conduit[0].resp_static!)).publicKey.toString('hex')).toBe('c57108c49cdff889ccf0cb1186e609b0dff30db57ef0112ce1a1016140c45b5b');
  });
});

describe('the handshake inside Electron', () => {
  const electronBin = path.join(process.cwd(), 'node_modules', '.bin', 'electron');
  it.skipIf(!fs.existsSync(electronBin))('reproduces every vector in Electron’s own Node, which has fewer ciphers than plain Node', () => {
    const runner = fileURLToPath(new URL('./electron-vectors.mjs', import.meta.url));
    const out = execFileSync(electronBin, [runner], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 30_000 });
    const result = JSON.parse(out.trim().split('\n').pop()!);
    expect(result.electron).toMatch(/^\d+\./);
    expect(result).toMatchObject({ passed: upstream.length + conduit.length, failures: [] });
  });

  it('uses only the primitives Electron and CryptoKit both have', () => {
    const dir = fileURLToPath(new URL('../', import.meta.url));
    const sources = fs.readdirSync(dir).filter((f) => f.endsWith('.ts')).map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n');
    const named = [...sources.matchAll(/['"`]((?:aes|sha|des|rc|camellia|aria|sm)[-\w]*\d[-\w]*)['"`]/gi)].map((m) => m[1].toLowerCase());
    expect(new Set(named)).toEqual(new Set(['aes-256-gcm', 'sha256']));
    expect(sources).not.toMatch(/chacha|blake|poly1305/i);
  });
});

describe('keys the other side cannot choose', () => {
  it('refuses a low-order public key, whose shared secret is all zeros', () => {
    const mine = keyPairFromPrivate(Buffer.alloc(32, 5));
    expect(() => dh(mine, Buffer.alloc(32))).toThrow(NoiseError);
    expect(() => dh(mine, Buffer.alloc(31))).toThrow(/32 bytes/);
    expect(() => keyPairFromPrivate(Buffer.alloc(33))).toThrow(/32 bytes/);
  });

  it('ends a handshake whose first message carries a low-order ephemeral key, and refuses to go on', () => {
    const v = conduit[0];
    const host = () =>
      new HandshakeState({ pattern: 'IKpsk1', initiator: false, prologue: hex(v.resp_prologue), s: keyPairFromPrivate(hex(v.resp_static!)), psks: [hex(v.resp_psks![0])] });
    const lowOrder = Buffer.from(hex(v.messages[0].ciphertext));
    lowOrder.fill(0, 0, 32);
    const broken = host();
    expect(() => broken.readMessage(lowOrder)).toThrow(NoiseError);
    expect(() => broken.readMessage(hex(v.messages[0].ciphertext))).toThrow(/already failed/);
    expect(host().readMessage(hex(v.messages[0].ciphertext)).toString()).toBe('{"device":"Test iPhone"}');
  });
});
