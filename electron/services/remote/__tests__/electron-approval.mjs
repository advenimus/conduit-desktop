// Checks the approval vector inside Electron's own Node (BoringSSL), where the host checks phones'
// signatures. Run with ELECTRON_RUN_AS_NODE=1; prints one JSON line with the outcome.
import fs from 'node:fs';
import { approvalKeyFrom, verifyApproval } from '../approval-signature.ts';
import { parseLinkMessage } from '../../pairing/pairing-protocol.ts';

const v = JSON.parse(fs.readFileSync(new URL('../__vectors__/remote-approval.json', import.meta.url), 'utf8'));
const key = Buffer.from(v.approval_public_key, 'hex');
const offCurve = Buffer.from(key);
offCurve[64] ^= 1;
console.log(
  JSON.stringify({
    electron: process.versions.electron ?? null,
    verified: verifyApproval(key, v.fields, v.signature),
    refusedChanged: v.not_this_offer.every((change) => !verifyApproval(key, { ...v.fields, ...change }, v.signature)),
    keyRead: parseLinkMessage(Buffer.from(v.confirm_message))?.approvalKey?.equals(key) ?? false,
    offCurveRefused: approvalKeyFrom(offCurve) === null,
  }),
);
