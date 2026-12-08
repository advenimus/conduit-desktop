#!/usr/bin/env node
// PUSH SPIKE (throwaway): files the owner's APNs auth key as the local stack's APNs sandbox provider
// (project conduit-dev only) for the phone Debug build. Prints statuses only, never the key.
//   node apns-provider.mjs <api key file>
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const ENDPOINT = 'http://localhost:8085/v1';
const dir = path.join(os.homedir(), '.config', 'conduit-dev', 'apns');
const keyFile = fs.readdirSync(dir).find((f) => /^AuthKey_[A-Z0-9]+\.p8$/.test(f));
if (!keyFile) throw new Error(`no AuthKey_<id>.p8 in ${dir}`);
const apiKey = fs.readFileSync(process.argv[2], 'utf8').trim();
const body = {
  providerId: 'apns-sandbox',
  name: 'APNs sandbox (phone Debug build)',
  authKey: fs.readFileSync(path.join(dir, keyFile), 'utf8'),
  authKeyId: keyFile.slice('AuthKey_'.length, -'.p8'.length),
  teamId: 'JBTB5G7DRQ',
  bundleId: 'com.conduitapp.ios.dev',
  sandbox: true,
  enabled: true,
};
const res = await fetch(`${ENDPOINT}/messaging/providers/apns`, {
  method: 'POST',
  headers: { 'content-type': 'application/json', 'x-appwrite-project': 'conduit-dev', 'x-appwrite-key': apiKey },
  body: JSON.stringify(body),
});
const json = await res.json();
console.log(`provider: HTTP ${res.status} ${res.ok ? `${json.$id} enabled=${json.enabled} type=${json.type}` : json.message}`);
