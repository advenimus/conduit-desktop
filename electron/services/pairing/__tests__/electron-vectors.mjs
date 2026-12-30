// Replays every vector inside Electron's own Node (BoringSSL), which lacks ciphers plain Node has.
// Run with ELECTRON_RUN_AS_NODE=1; prints one JSON line with the outcome.
import fs from 'node:fs';
import { HandshakeState, keyPairFromPrivate } from '../noise.ts';
import { pairingCode } from '../pairing-protocol.ts';

const dir = new URL('../__vectors__/', import.meta.url);
const read = (name) => JSON.parse(fs.readFileSync(new URL(name, dir), 'utf8'));
const hex = (s) => Buffer.from(s, 'hex');
const failures = [];
let passed = 0;

function side(v, initiator) {
  const p = initiator ? 'init_' : 'resp_';
  return new HandshakeState({
    pattern: /^Noise_([A-Za-z0-9]+)_25519/.exec(v.protocol_name)[1],
    initiator,
    prologue: hex(v[`${p}prologue`]),
    s: v[`${p}static`] ? keyPairFromPrivate(hex(v[`${p}static`])) : undefined,
    ephemeral: keyPairFromPrivate(hex(v[`${p}ephemeral`])),
    rs: v[`${p}remote_static`] ? hex(v[`${p}remote_static`]) : undefined,
    psks: (v[`${p}psks`] ?? []).map(hex),
  });
}

for (const v of [...read('noise-upstream-aesgcm-sha256.json').vectors, ...read('conduit-pairing.json').sessions]) {
  try {
    const init = side(v, true);
    const resp = side(v, false);
    v.messages.forEach((m, i) => {
      const [tx, rx] = i % 2 === 0 ? [init, resp] : [resp, init];
      const ct = tx.finished ? tx.split().send.encryptWithAd(Buffer.alloc(0), hex(m.payload)) : tx.writeMessage(hex(m.payload));
      const pt = rx.finished ? rx.split().receive.decryptWithAd(Buffer.alloc(0), ct) : rx.readMessage(ct);
      if (ct.toString('hex') !== m.ciphertext || pt.toString('hex') !== m.payload) throw new Error(`message ${i}`);
    });
    const h = init.split().handshakeHash;
    if (v.handshake_hash && h.toString('hex') !== v.handshake_hash) throw new Error('handshake hash');
    if (v.pairing_code && pairingCode(h) !== v.pairing_code) throw new Error('pairing code');
    passed += 1;
  } catch (err) {
    failures.push(`${v.protocol_name}: ${err.message}`);
  }
}
console.log(JSON.stringify({ electron: process.versions.electron ?? null, passed, failures }));
