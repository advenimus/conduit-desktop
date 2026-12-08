#!/usr/bin/env node
// PUSH SPIKE (throwaway): sends one push straight to the APNs sandbox with `mutable-content`, which the
// local Appwrite's APNs adapter never sets, so the notification service extension runs. Signs the
// provider token in memory with the owner's key; prints statuses only.
//   node send-apns-direct.mjs <device token> [requestId] [--answered] [--collapse <id>] [--body <text>]
import crypto from 'node:crypto';
import fs from 'node:fs';
import http2 from 'node:http2';
import os from 'node:os';
import path from 'node:path';

const args = process.argv.slice(2);
const flag = (name) => args.includes(name);
const option = (name) => (args.includes(name) ? args[args.indexOf(name) + 1] : undefined);
const [token, maybeId] = args;
const requestId = maybeId && !maybeId.startsWith('--') ? maybeId : undefined;
const collapseId = option('--collapse');
const body = option('--body') ?? 'Your agent needs you';
const dir = path.join(os.homedir(), '.config', 'conduit-dev', 'apns');
const keyFile = fs.readdirSync(dir).find((f) => /^AuthKey_[A-Z0-9]+\.p8$/.test(f));
const keyId = keyFile.slice('AuthKey_'.length, -'.p8'.length);
const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
const unsigned = `${b64({ alg: 'ES256', kid: keyId })}.${b64({ iss: 'JBTB5G7DRQ', iat: Math.floor(Date.now() / 1000) })}`;
const signature = crypto.sign('sha256', Buffer.from(unsigned), { key: fs.readFileSync(path.join(dir, keyFile)), dsaEncoding: 'ieee-p1363' });
const jwt = `${unsigned}.${signature.toString('base64url')}`;
const sentAtMs = Date.now();
const payload = {
  aps: { alert: { title: 'Conduit Dev', body }, 'mutable-content': 1, category: 'conduit.agent', sound: 'default' },
  sentAtMs,
  ...(requestId && !flag('--answered') ? { requestId } : {}),
  ...(requestId && flag('--answered') ? { answered: requestId } : {}),
};
const client = http2.connect('https://api.sandbox.push.apple.com');
const req = client.request({
  ':method': 'POST',
  ':path': `/3/device/${token}`,
  authorization: `bearer ${jwt}`,
  'apns-topic': 'com.conduitapp.ios.dev',
  'apns-push-type': 'alert',
  'apns-priority': '10',
  ...(collapseId ? { 'apns-collapse-id': collapseId } : {}),
});
let status = 0;
let reply = '';
req.on('response', (h) => (status = h[':status']));
req.on('data', (c) => (reply += c));
req.on('end', () => {
  console.log(JSON.stringify({ status, reply, sentAtMs, apnsMs: Date.now() - sentAtMs }));
  client.close();
});
req.end(JSON.stringify(payload));
