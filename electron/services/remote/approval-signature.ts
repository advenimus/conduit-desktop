/**
 * The proof a paired phone sends to allow an always-ask question: an ECDSA P-256 SHA-256 signature,
 * made by a key in the phone's Secure Enclave that signs only after Face ID or the passcode, over
 * the exact offer the host made. docs/REMOTE_LINK.md is the contract; the vector in __vectors__ pins
 * the bytes.
 *
 * No runtime relative imports: the live harness's stand-in phone loads this file directly.
 */

import crypto from 'node:crypto';

const LABEL = 'conduit-approval-v1';
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
/** An uncompressed P-256 point: 0x04, then x and y of 32 bytes each. */
export const APPROVAL_KEY_BYTES = 65;
const COORD_BYTES = 32;
const UNCOMPRESSED = 0x04;
const FIELD_MAX = 0xffff;
/** base64url, no padding, of r and s of 32 bytes each. */
const SIGNATURE_RE = /^[A-Za-z0-9_-]{86}$/;

/** What one signature binds: the host's offer for one question on one link, and the choice. */
export interface ApprovalFields {
  readonly linkId: string;
  readonly requestId: string;
  readonly call: string;
  readonly offerId: string;
  /** When the offer expires, in milliseconds since 1970 by the host's clock. */
  readonly expiresAt: number;
  readonly nonce: string;
  readonly choice: string;
}

function field(text: string): Buffer {
  const bytes = Buffer.from(text, 'utf8');
  if (bytes.length > FIELD_MAX) throw new Error('an approval field is at most 65,535 bytes');
  const length = Buffer.alloc(2);
  length.writeUInt16BE(bytes.length);
  return Buffer.concat([length, bytes]);
}

/** The exact bytes signed: the label, the link id's 16 bytes, then each field in a fixed order. */
export function approvalMessage(f: ApprovalFields): Buffer {
  if (!UUID_RE.test(f.linkId)) throw new Error('a link id is a lowercase UUID');
  const expiry = Buffer.alloc(8);
  expiry.writeBigUInt64BE(BigInt(f.expiresAt));
  return Buffer.concat([
    Buffer.from(LABEL),
    Buffer.from(f.linkId.replace(/-/g, ''), 'hex'),
    field(f.requestId),
    field(f.call),
    field(f.offerId),
    expiry,
    field(f.nonce),
    field(f.choice),
  ]);
}

/** The phone's public key from its raw form, or null for anything but a point on P-256. */
export function approvalKeyFrom(raw: Uint8Array): crypto.KeyObject | null {
  if (raw.length !== APPROVAL_KEY_BYTES || raw[0] !== UNCOMPRESSED) return null;
  const bytes = Buffer.from(raw);
  try {
    return crypto.createPublicKey({
      key: {
        kty: 'EC',
        crv: 'P-256',
        x: bytes.subarray(1, 1 + COORD_BYTES).toString('base64url'),
        y: bytes.subarray(1 + COORD_BYTES).toString('base64url'),
      },
      format: 'jwk',
    });
  } catch {
    return null;
  }
}

/** True only for a signature by `key` over exactly these fields. */
export function verifyApproval(key: Uint8Array, fields: ApprovalFields, signature: string): boolean {
  const publicKey = approvalKeyFrom(key);
  if (!publicKey || !SIGNATURE_RE.test(signature)) return false;
  return crypto.verify('sha256', approvalMessage(fields), { key: publicKey, dsaEncoding: 'ieee-p1363' }, Buffer.from(signature, 'base64url'));
}

/** What a phone does with its key; here for the stand-in phone and tests. */
export function signApproval(privateKey: crypto.KeyObject, fields: ApprovalFields): string {
  return crypto.sign('sha256', approvalMessage(fields), { key: privateKey, dsaEncoding: 'ieee-p1363' }).toString('base64url');
}
