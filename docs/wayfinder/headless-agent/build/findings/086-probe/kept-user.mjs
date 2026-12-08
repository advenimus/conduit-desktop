#!/usr/bin/env node
// PUSH SPIKE (throwaway): one pro account on the local stack that the phone stays signed in to across
// runs (not a "verify-" account, so the harness's stale sweep leaves it). Writes {id, email, password}
// to <file> (mode 600).
//   node kept-user.mjs create <file>   |   node kept-user.mjs delete <file>
import crypto from 'node:crypto';
import fs from 'node:fs';
import { Users } from 'node-appwrite';

const HARNESS = '/Users/chris/orca/workspaces/conduit-desktop/headless-remote/scripts/verify';
const { adminClient, rows, setTier } = await import(`${HARNESS}/lib/backend.mjs`);
const [cmd, file] = process.argv.slice(2);
const users = new Users(adminClient());
if (cmd === 'create') {
  if (fs.existsSync(file)) {
    console.log('kept user already exists');
    process.exit(0);
  }
  const user = { id: crypto.randomUUID(), email: 'push-spike-device@conduit.local', password: crypto.randomBytes(18).toString('base64url') };
  await users.create({ userId: user.id, email: user.email, password: user.password, name: 'push spike device' });
  await users.updateEmailVerification({ userId: user.id, emailVerification: true });
  for (let i = 0; i < 80 && !(await rows('user_profiles', { id: user.id }, { columns: 'id' })).length; i++) await new Promise((r) => setTimeout(r, 250));
  await setTier(user.id, 'pro');
  fs.writeFileSync(file, JSON.stringify(user), { mode: 0o600 });
  console.log(`kept user ${user.email} (${user.id})`);
} else if (cmd === 'delete') {
  const user = JSON.parse(fs.readFileSync(file, 'utf8'));
  await users.delete({ userId: user.id });
  fs.rmSync(file);
  console.log(`deleted ${user.email}`);
} else {
  throw new Error('usage: kept-user.mjs create|delete <file>');
}
