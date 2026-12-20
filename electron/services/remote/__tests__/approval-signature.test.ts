// @vitest-environment node
import { execFileSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { confirmMessage } from '../../pairing/pairing-protocol.js';
import { approvalKeyFrom, approvalMessage, signApproval, verifyApproval, type ApprovalFields } from '../approval-signature.js';

const FIELDS: ApprovalFields = {
  linkId: '0f1e2d3c-4b5a-4968-8776-655443322110',
  requestId: 'q-1',
  call: 'tag-1',
  offerId: 'offer-1',
  expiresAt: 1_796_000_120_000,
  nonce: 'nonce-1',
  choice: 'once',
};

function phoneKey() {
  const { privateKey, publicKey } = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' });
  const raw = publicKey.export({ format: 'der', type: 'spki' }).subarray(-65);
  return { privateKey, raw };
}

describe('the bytes a phone signs to allow an always-ask question', () => {
  it('are the label, the link id, then each field length-prefixed, with the expiry as 8 bytes', () => {
    expect(approvalMessage(FIELDS).toString('hex')).toBe(
      Buffer.concat([
        Buffer.from('conduit-approval-v1'),
        Buffer.from('0f1e2d3c4b5a49688776655443322110', 'hex'),
        Buffer.from('0003', 'hex'),
        Buffer.from('q-1'),
        Buffer.from('0005', 'hex'),
        Buffer.from('tag-1'),
        Buffer.from('0007', 'hex'),
        Buffer.from('offer-1'),
        Buffer.from('000001a229f2fcc0', 'hex'),
        Buffer.from('0007', 'hex'),
        Buffer.from('nonce-1'),
        Buffer.from('0004', 'hex'),
        Buffer.from('once'),
      ]).toString('hex'),
    );
  });

  it('differ when any field differs', () => {
    const base = approvalMessage(FIELDS).toString('hex');
    const changed: Partial<ApprovalFields>[] = [
      { linkId: '0f1e2d3c-4b5a-4968-8776-655443322111' },
      { requestId: 'q-2' },
      { call: 'tag-2' },
      { offerId: 'offer-2' },
      { expiresAt: FIELDS.expiresAt + 1 },
      { nonce: 'nonce-2' },
      { choice: 'deny' },
      { requestId: 'q-1t', call: 'ag-1' },
    ];
    for (const over of changed) expect(approvalMessage({ ...FIELDS, ...over }).toString('hex')).not.toBe(base);
  });

  it('counts a field’s length in UTF-8 bytes', () => {
    const message = approvalMessage({ ...FIELDS, requestId: 'é' });
    expect(message.subarray(35, 39).toString('hex')).toBe('0002c3a9');
  });

  it('refuse a field too long to prefix, and a link id that is not a lowercase UUID', () => {
    expect(() => approvalMessage({ ...FIELDS, requestId: 'x'.repeat(65_536) })).toThrow(/at most 65,535 bytes/);
    for (const linkId of [FIELDS.linkId.toUpperCase(), `0${FIELDS.linkId}`, `${FIELDS.linkId}0`, FIELDS.linkId.replace(/-/g, ''), 'not-a-uuid']) {
      expect(() => approvalMessage({ ...FIELDS, linkId }), linkId).toThrow(/lowercase UUID/);
    }
    expect(approvalMessage({ ...FIELDS, requestId: 'x'.repeat(65_535) }).length).toBeGreaterThan(65_535);
  });
});

describe('the phone’s approval key', () => {
  it('is taken as a 65-byte uncompressed P-256 point', () => {
    expect(approvalKeyFrom(phoneKey().raw)).not.toBeNull();
  });

  it('is refused at another length, compressed, or off the curve', () => {
    const { raw } = phoneKey();
    expect(approvalKeyFrom(raw.subarray(1))).toBeNull();
    expect(approvalKeyFrom(Buffer.concat([raw, Buffer.from([0])]))).toBeNull();
    expect(approvalKeyFrom(Buffer.concat([Buffer.from([2]), raw.subarray(1)]))).toBeNull();
    const offCurve = Buffer.from(raw);
    offCurve[64] ^= 1;
    expect(approvalKeyFrom(offCurve)).toBeNull();
    expect(approvalKeyFrom(Buffer.alloc(65))).toBeNull();
  });
});

describe('checking an answer’s signature', () => {
  it('takes a signature the phone’s key made over these exact fields', () => {
    const { privateKey, raw } = phoneKey();
    const sig = signApproval(privateKey, FIELDS);
    expect(sig).toMatch(/^[A-Za-z0-9_-]{86}$/);
    expect(verifyApproval(raw, FIELDS, sig)).toBe(true);
  });

  it('refuses a signature over other fields, by another key, changed, or not one at all', () => {
    const { privateKey, raw } = phoneKey();
    const sig = signApproval(privateKey, FIELDS);
    expect(verifyApproval(raw, { ...FIELDS, offerId: 'offer-2' }, sig)).toBe(false);
    expect(verifyApproval(raw, { ...FIELDS, choice: 'asset_in_chat' }, sig)).toBe(false);
    expect(verifyApproval(phoneKey().raw, FIELDS, sig)).toBe(false);
    const flipped = Buffer.from(sig, 'base64url');
    flipped[10] ^= 1;
    expect(verifyApproval(raw, FIELDS, flipped.toString('base64url'))).toBe(false);
    expect(verifyApproval(raw, FIELDS, `${sig}A`)).toBe(false);
    expect(verifyApproval(raw, FIELDS, sig.slice(1))).toBe(false);
    expect(verifyApproval(raw, FIELDS, `${sig.slice(0, 85)}+`)).toBe(false);
    for (const loose of [`${sig}=`, ` ${sig}`, `${sig}\n`, `\n${sig}`]) expect(verifyApproval(raw, FIELDS, loose), JSON.stringify(loose)).toBe(false);
    expect(verifyApproval(raw, FIELDS, '')).toBe(false);
    const der = crypto.sign('sha256', approvalMessage(FIELDS), privateKey).toString('base64url');
    expect(verifyApproval(raw, FIELDS, der)).toBe(false);
  });

  it('refuses every signature when the key is not a usable key', () => {
    const { privateKey } = phoneKey();
    expect(verifyApproval(Buffer.alloc(65), FIELDS, signApproval(privateKey, FIELDS))).toBe(false);
  });
});

describe('the approval vector the phone runs too', () => {
  const vector = JSON.parse(fs.readFileSync(fileURLToPath(new URL('../__vectors__/remote-approval.json', import.meta.url)), 'utf8')) as {
    approval_private_key: string;
    approval_public_key: string;
    confirm_message: string;
    fields: ApprovalFields;
    message: string;
    signature: string;
    not_this_offer: Partial<ApprovalFields>[];
  };
  const key = Buffer.from(vector.approval_public_key, 'hex');

  it('builds the same bytes and checks its signature', () => {
    const ecdh = crypto.createECDH('prime256v1');
    ecdh.setPrivateKey(Buffer.from(vector.approval_private_key, 'hex'));
    expect(ecdh.getPublicKey().equals(key)).toBe(true);
    expect(approvalMessage(vector.fields).toString('hex')).toBe(vector.message);
    expect(verifyApproval(key, vector.fields, vector.signature)).toBe(true);
    expect(confirmMessage(key).toString('utf8')).toBe(vector.confirm_message);
  });

  it('refuses its signature once any field differs', () => {
    expect(vector.not_this_offer).toHaveLength(7);
    for (const change of vector.not_this_offer) expect(verifyApproval(key, { ...vector.fields, ...change }, vector.signature), JSON.stringify(change)).toBe(false);
  });

  const electronBin = path.join(process.cwd(), 'node_modules', '.bin', 'electron');
  it.skipIf(!fs.existsSync(electronBin))('checks the same inside Electron’s own Node, where the host checks it', () => {
    const runner = fileURLToPath(new URL('./electron-approval.mjs', import.meta.url));
    const out = execFileSync(electronBin, [runner], { env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' }, encoding: 'utf8', timeout: 30_000 });
    const result = JSON.parse(out.trim().split('\n').pop()!);
    expect(result).toEqual({ electron: expect.stringMatching(/^\d+\./), verified: true, refusedChanged: true, keyRead: true, offCurveRefused: true });
  });
});
