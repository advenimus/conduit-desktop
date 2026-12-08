#!/usr/bin/env node
// PUSH SPIKE (throwaway): sends one push through the local Appwrite's Messaging (APNs sandbox provider)
// to every push target of a user, then follows the message until Appwrite says it was sent.
//   node send-appwrite-push.mjs <api key file> <user id> [needs|replied|done] [requestId]
import crypto from 'node:crypto';
import fs from 'node:fs';

const TEXTS = { needs: 'Your agent needs you', replied: 'Your agent replied', done: 'Your agent is done' };
const [keyFile, userId, kind = 'needs', requestId] = process.argv.slice(2);
const headers = { 'content-type': 'application/json', 'x-appwrite-project': 'conduit-dev', 'x-appwrite-key': fs.readFileSync(keyFile, 'utf8').trim() };
const base = 'http://localhost:8085/v1/messaging';
const messageId = `spike-${crypto.randomBytes(6).toString('hex')}`;
const sentAtMs = Date.now();
const res = await fetch(`${base}/messages/push`, {
  method: 'POST',
  headers,
  body: JSON.stringify({
    messageId,
    title: 'Conduit Dev',
    body: TEXTS[kind],
    users: [userId],
    action: 'conduit.agent',
    data: { sentAtMs, ...(requestId ? { requestId } : {}) },
  }),
});
const created = await res.json();
console.log(`create ${messageId}: HTTP ${res.status} status=${created.status ?? created.message}`);
for (let i = 0; i < 60; i++) {
  await new Promise((r) => setTimeout(r, 500));
  const m = await (await fetch(`${base}/messages/${messageId}`, { headers })).json();
  if (m.status !== 'processing' && m.status !== 'scheduled') {
    console.log(JSON.stringify({ messageId, sentAtMs, status: m.status, deliveredTotal: m.deliveredTotal, deliveryErrors: m.deliveryErrors, appwriteDoneMs: Date.now() - sentAtMs }));
    break;
  }
}
