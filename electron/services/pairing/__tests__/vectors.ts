// Test vectors for the pairing link: the official Noise ones and the Conduit one the iOS side runs too.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import { HandshakeState, keyPairFromPrivate, type NoisePattern } from '../noise.js';

interface VectorMessage {
  payload: string;
  ciphertext: string;
}

export interface Vector {
  protocol_name: string;
  init_prologue: string;
  resp_prologue: string;
  init_static?: string;
  resp_static?: string;
  init_ephemeral: string;
  resp_ephemeral: string;
  init_remote_static?: string;
  resp_remote_static?: string;
  init_psks?: string[];
  resp_psks?: string[];
  handshake_hash?: string;
  messages: VectorMessage[];
}

const VECTORS = fileURLToPath(new URL('../__vectors__/', import.meta.url));
export const hex = (s: string) => Buffer.from(s, 'hex');
const read = (name: string) => JSON.parse(fs.readFileSync(path.join(VECTORS, name), 'utf8'));
export const upstream: Vector[] = read('noise-upstream-aesgcm-sha256.json').vectors;
export const conduit: Vector[] = read('conduit-pairing.json').sessions;

export function side(v: Vector, initiator: boolean): HandshakeState {
  const p = initiator ? 'init_' : 'resp_';
  const field = (k: string) => (v as unknown as Record<string, unknown>)[p + k];
  const pattern = /^Noise_([A-Za-z0-9]+)_25519_AESGCM_SHA256$/.exec(v.protocol_name)![1] as NoisePattern;
  return new HandshakeState({
    pattern,
    initiator,
    prologue: hex(field('prologue') as string),
    s: field('static') ? keyPairFromPrivate(hex(field('static') as string)) : undefined,
    ephemeral: keyPairFromPrivate(hex(field('ephemeral') as string)),
    rs: field('remote_static') ? hex(field('remote_static') as string) : undefined,
    psks: ((field('psks') as string[] | undefined) ?? []).map(hex),
  });
}

/** Plays every message of a vector through both sides; returns the two finished sides. */
export function replay(v: Vector): { init: HandshakeState; resp: HandshakeState } {
  const init = side(v, true);
  const resp = side(v, false);
  v.messages.forEach((msg, i) => {
    const [tx, rx] = i % 2 === 0 ? [init, resp] : [resp, init];
    const payload = hex(msg.payload);
    let ct: Buffer;
    let pt: Buffer;
    if (!tx.finished) {
      ct = tx.writeMessage(payload);
      pt = rx.readMessage(ct);
    } else {
      ct = tx.split().send.encryptWithAd(Buffer.alloc(0), payload);
      pt = rx.split().receive.decryptWithAd(Buffer.alloc(0), ct);
    }
    expect(ct.toString('hex'), `message ${i} ciphertext`).toBe(msg.ciphertext);
    expect(pt.toString('hex'), `message ${i} payload`).toBe(msg.payload);
  });
  return { init, resp };
}
