// A host key for the harness's local SSH servers.

import { createHash, generateKeyPairSync } from 'node:crypto';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);

/**
 * A fresh P-256 host key as a PEM string that ssh2 parses every time. Not ssh2's
 * utils.generateKeyPairSync('ed25519'): it strips the key's own leading zero bytes, so 1 key in 256
 * comes out malformed, and ssh2 reads ed25519 private keys only in that OpenSSH format.
 */
export function newHostKey() {
  return generateKeyPairSync('ec', {
    namedCurve: 'prime256v1',
    privateKeyEncoding: { type: 'sec1', format: 'pem' },
    publicKeyEncoding: { type: 'spki', format: 'pem' },
  }).privateKey;
}

/** The host key's OpenSSH fingerprint ("SHA256:" and unpadded base64) and key type, as the app shows them. */
export function hostKeyIdentity(privatePem) {
  const { utils } = require('ssh2');
  const key = utils.parseKey(privatePem);
  const fingerprint = `SHA256:${createHash('sha256').update(key.getPublicSSH()).digest('base64').replace(/=+$/, '')}`;
  return { fingerprint, description: key.type };
}
