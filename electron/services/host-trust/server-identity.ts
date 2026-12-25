// How an SSH host key and an RDP certificate are named and fingerprinted for the trust check.

import { createHash, X509Certificate } from 'node:crypto';
import { isIP } from 'node:net';
import type { CertificateFacts, CertificateProblem } from './certificate-facts.js';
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

/** The server picks these names, so a long one is cut before it can push the fingerprint out of view. */
const MAX_NAME_LENGTH = 200;
/** What a short view shows of one; a name longer than this puts the server's own name first. */
export const SHORT_NAME_LENGTH = 120;

function oneLine(dn: string): string {
  const parts = dn
    .split('\n')
    .map((part) => part.trim())
    .filter(Boolean);
  const line = parts.join(', ');
  if (line.length <= SHORT_NAME_LENGTH) return line;
  const isName = (part: string) => part.startsWith('CN=');
  const nameFirst = [...parts.filter(isName), ...parts.filter((part) => !isName(part))].join(', ');
  return nameFirst.length <= MAX_NAME_LENGTH ? nameFirst : `${nameFirst.slice(0, MAX_NAME_LENGTH)}...`;
}

function isIssuedTo(cert: X509Certificate, host: string): boolean {
  const name = host.replace(/^\[|\]$/g, '').replace(/%.*$/, '').replace(/\.$/, '');
  try {
    return (isIP(name) !== 0 && cert.checkIP(name) !== undefined) || cert.checkHost(name) !== undefined;
  } catch {
    return false;
  }
}

function isSelfSigned(cert: X509Certificate): boolean {
  try {
    return cert.subject === cert.issuer && cert.verify(cert.publicKey);
  } catch {
    return false;
  }
}

function certificateFacts(cert: X509Certificate, host: string, now: Date): CertificateFacts {
  const from = new Date(cert.validFrom);
  const to = new Date(cert.validTo);
  const problems: CertificateProblem[] = [];
  if (!isIssuedTo(cert, host)) problems.push('other_name');
  if (to < now) problems.push('expired');
  if (from > now) problems.push('not_yet_valid');
  return { issuer: oneLine(cert.issuer), self_signed: isSelfSigned(cert), valid_from: isoDate(from), valid_to: isoDate(to), problems };
}

function isoDate(date: Date): string {
  return Number.isNaN(date.getTime()) ? '' : date.toISOString();
}

/** null when the PEM is not a certificate. */
export function rdpCertificateIdentity(
  req: { host: string; port: number; hop: 'gateway' | 'target'; pem: string },
  now: Date = new Date(),
): ServerIdentity | null {
  let cert: X509Certificate;
  try {
    cert = new X509Certificate(req.pem);
  } catch {
    return null;
  }
  return {
    protocol: 'rdp',
    hop: req.hop,
    host: req.host,
    port: req.port,
    fingerprint: cert.fingerprint256,
    description: oneLine(cert.subject),
    certificate: certificateFacts(cert, req.host, now),
  };
}
