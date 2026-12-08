import { createPrivateKey, createPublicKey } from 'node:crypto';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { basename } from 'node:path';
import { parseArgs } from 'node:util';
import { envFile, newLookupSigningKey, readEnv, setEnvLine } from './setup-local.ts';

// Sets up push on the local stack only: the lookup signing key (made here if missing) and, with
// --apns, the team's APNs key for the phone Debug build. Writes the local env file; run
// `npm run appwrite:deploy` after to hand them to the function. Prints the relay's public lookup key.
//
//   node appwrite/scripts/local-push.ts [--apns <AuthKey_ID.p8> --team <TEAM> --topic <bundle id> [--production]]

const { values } = parseArgs({
  options: { apns: { type: 'string' }, team: { type: 'string' }, topic: { type: 'string' }, production: { type: 'boolean', default: false } },
});
const file = envFile();
if (!existsSync(file)) throw new Error(`${file} not found; run npm run appwrite:setup first`);
const env = readEnv(file);
if (!/^http:\/\/(localhost|127\.0\.0\.1)[:/]/.test(env.APPWRITE_ENDPOINT ?? '')) throw new Error('refusing: not a local stack');
let text = readFileSync(file, 'utf8');
const signing = env.CONDUIT_LOOKUP_SIGNING_KEY || newLookupSigningKey();
text = setEnvLine(text, 'CONDUIT_LOOKUP_SIGNING_KEY', signing);
if (values.apns) {
  const keyId = /^AuthKey_([A-Z0-9]{10})\.p8$/.exec(basename(values.apns))?.[1];
  if (!keyId || !values.team || !values.topic) throw new Error('--apns needs a file named AuthKey_<key id>.p8, --team and --topic');
  const pem = readFileSync(values.apns, 'utf8');
  createPrivateKey(pem);
  text = setEnvLine(text, 'CONDUIT_APNS_KEY', Buffer.from(pem).toString('base64'));
  text = setEnvLine(text, 'CONDUIT_APNS_KEY_ID', keyId);
  text = setEnvLine(text, 'CONDUIT_APNS_TEAM_ID', values.team);
  text = setEnvLine(text, 'CONDUIT_APNS_TOPIC', values.topic);
  text = setEnvLine(text, 'CONDUIT_APNS_ENVIRONMENT', values.production ? 'production' : 'sandbox');
}
writeFileSync(file, text, { mode: 0o600 });
const publicKey = createPublicKey(createPrivateKey({ key: Buffer.from(signing, 'base64'), format: 'der', type: 'pkcs8' })).export({ format: 'jwk' }).x;
console.log(`[local-push] wrote ${file}${values.apns ? ' (APNs set)' : ''}`);
console.log(`[local-push] relay setting: RELAY_LOOKUP_PUBLIC_KEY=${publicKey}`);
