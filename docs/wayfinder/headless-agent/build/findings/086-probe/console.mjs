#!/usr/bin/env node
// PUSH SPIKE (throwaway): local-stack-only console calls for the push spike. Reads the console login
// from the local stack's env file; prints statuses only, never a key or secret.
//   node console.mjs platform          add the phone Debug build's Apple platform (com.conduitapp.ios.dev)
//   node console.mjs key <file>         make a messaging-scoped API key and write it to <file> (mode 600)
//   node console.mjs drop-key <file>    delete that key and the file
import fs from 'node:fs';

const ENV_FILE = process.env.CONDUIT_APPWRITE_ENV ?? '/Volumes/SSD Storage/.conduit-dev/appwrite/conduit-dev.env';
const env = Object.fromEntries(fs.readFileSync(ENV_FILE, 'utf8').split('\n').filter((l) => l.includes('=')).map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
const ENDPOINT = env.APPWRITE_ENDPOINT;
const PROJECT = env.APPWRITE_PROJECT_ID;
if (!ENDPOINT.startsWith('http://localhost')) throw new Error('local stack only');
let cookie = '';

async function call(method, path, body, project = 'console') {
  const res = await fetch(`${ENDPOINT}${path}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-appwrite-project': project, ...(cookie ? { cookie } : {}) },
    body: body ? JSON.stringify(body) : undefined,
  });
  const set = res.headers.getSetCookie?.() ?? [];
  const session = set.map((c) => c.split(';')[0]).filter((c) => c.startsWith('a_session'));
  if (session.length) cookie = session.join('; ');
  const text = await res.text();
  return { status: res.status, json: text ? JSON.parse(text) : {} };
}

const login = await call('POST', '/account/sessions/email', { email: env.CONSOLE_EMAIL, password: env.CONSOLE_PASSWORD });
if (login.status >= 300) throw new Error(`console sign-in: HTTP ${login.status}`);
const [cmd, file] = process.argv.slice(2);
if (cmd === 'platform') {
  const r = await call('POST', `/projects/${PROJECT}/platforms`, { platformId: 'ios-dev', type: 'apple-ios', name: 'com.conduitapp.ios.dev', key: 'com.conduitapp.ios.dev' });
  console.log(`platform: HTTP ${r.status}`);
} else if (cmd === 'key') {
  const keyId = 'push-spike';
  const r = await call('POST', `/projects/${PROJECT}/keys`, {
    keyId,
    name: 'push spike (delete after)',
    scopes: ['providers.read', 'providers.write', 'topics.read', 'subscribers.read', 'targets.read', 'targets.write', 'messages.read', 'messages.write', 'users.read', 'users.write'],
  });
  if (r.status >= 300) throw new Error(`key: HTTP ${r.status} ${JSON.stringify(r.json).slice(0, 200)}`);
  fs.writeFileSync(file, r.json.secret, { mode: 0o600 });
  console.log(`key ${keyId}: HTTP ${r.status}, written to ${file}`);
} else if (cmd === 'drop-key') {
  const r = await call('DELETE', `/projects/${PROJECT}/keys/push-spike`);
  if (file) fs.rmSync(file, { force: true });
  console.log(`drop key: HTTP ${r.status}`);
} else {
  throw new Error('usage: console.mjs platform | key <file> | drop-key <file>');
}
