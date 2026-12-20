// How an SSH host key and an RDP certificate are named and fingerprinted for the trust check.

import { createHash, X509Certificate } from 'node:crypto';
import type { ServerIdentity } from './host-trust.js';

/** OpenSSH's form: "SHA256:" and the unpadded base64 of the key blob's SHA-256. */
export function sshFingerprint(keyBlob: Buffer): string {
  return `SHA256:${createHash('sha256').update(keyBlob).digest('base64').replace(/=+$/, '')}`;
}

/** The key type the blob starts with ("ssh-ed25519", "ecdsa-sha2-nistp256", ...); "unknown" when unreadable. */
export function sshKeyType(keyBlob: Buffer): string {
  if (keyBlob.length < 4) return 'unknown';
  const len = keyBlob.readUInt32BE(0);
  if (len === 0 || len > 64 || keyBlob.length < 4 + len) return 'unknown';
  const name = keyBlob.subarray(4, 4 + len).toString('ascii');
  return /^[\x21-\x7e]+$/.test(name) ? name : 'unknown';
}

export function sshHostKeyIdentity(host: string, port: number, keyBlob: Buffer): ServerIdentity {
  return { protocol: 'ssh', hop: 'target', host, port, fingerprint: sshFingerprint(keyBlob), description: sshKeyType(keyBlob) };
}

function oneLine(dn: string): string {
  return dn
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean)
    .join(', ');
}

/** null when the PEM is not a certificate. */
export function rdpCertificateIdentity(req: { host: string; port: number; hop: 'gateway' | 'target'; pem: string }): ServerIdentity | null {
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(req.pem);
  } catch {
    return null;
  }
  return { protocol: 'rdp', hop: req.hop, host: req.host, port: req.port, fingerprint: cert.fingerprint256, description: oneLine(cert.subject) };
}
