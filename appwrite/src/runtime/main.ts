import { timingSafeEqual } from 'node:crypto';
import { Client, Storage, TablesDB, Users } from 'node-appwrite';
import type { Caller } from '../api/context.ts';
import { type ApiRequest, type Deps, handle } from '../api/handler.ts';
import { userCreated, userDeleted, type NewUser } from '../api/jobs.ts';
import { AppwriteStore } from '../api/store.ts';
import { appwriteEffects } from './effects.ts';
import type { Push } from '../api/rpc/push.ts';
import { apnsSender } from '../api/push/apns-sender.ts';
import { ed25519SigningKey, providerTokens } from '../api/push/keys.ts';
import { apnsSettings } from '../api/push/settings.ts';
import { AppwriteDirectory, AppwriteFiles } from './services.ts';
import { nightlyRun } from './housekeeping.ts';
import { reportPushFailure } from './operations.ts';
import { hasCaller, userCaller } from './caller.ts';

// The single Appwrite function behind the apps: HTTP executions carry PostgREST-style requests,
// user events replace the auth.users triggers, and the daily schedule replaces pg_cron.

interface FnContext {
  req: { headers: Record<string, string>; bodyText?: string; bodyJson?: unknown };
  res: { json: (body: unknown, status?: number) => unknown };
  log: (msg: unknown) => void;
  error: (msg: unknown) => void;
}

const env = process.env;

/** Read once per container, so a warm function reuses its APNs provider token as APNs asks. */
const apns = apnsSettings(env);
const apnsTokens = apns ? providerTokens(apns) : null;
const lookupKey = ed25519SigningKey(env.CONDUIT_LOOKUP_SIGNING_KEY);
const relayKey = ed25519SigningKey(env.CONDUIT_RELAY_SIGNING_KEY);
const push: Push = {
  lookupKey: () => lookupKey,
  sender: () => (apns && apnsTokens ? apnsSender({ origin: apns.origin, topic: apns.topic, tokens: apnsTokens, now: Date.now }) : null),
};

function sameSecret(a: string | undefined, b: string | undefined): boolean {
  if (!a || !b) return false;
  const x = Buffer.from(a);
  const y = Buffer.from(b);
  return x.length === y.length && timingSafeEqual(x, y);
}

function build(key: string): { client: Client; deps: Deps } {
  const client = new Client()
    .setEndpoint(env.CONDUIT_API_ENDPOINT ?? env.APPWRITE_FUNCTION_API_ENDPOINT ?? '')
    .setProject(env.APPWRITE_FUNCTION_PROJECT_ID ?? '')
    .setKey(key);
  const store = new AppwriteStore(new TablesDB(client));
  const files = new AppwriteFiles(client);
  return {
    client,
    deps: { store, files, directory: new AppwriteDirectory(client), effects: appwriteEffects(env, client, store, files), abuseChecks: env.CONDUIT_ABUSE_CHECKS !== 'off', push, relayKey },
  };
}

async function callerFor(client: Client, headers: Record<string, string>): Promise<Caller> {
  const uid = headers['x-appwrite-user-id'];
  if (uid) return userCaller(uid, headers['x-appwrite-client-ip'] || null, (userId) => new Users(client).get({ userId }));
  if (sameSecret(headers['x-conduit-service'], env.CONDUIT_SERVICE_SECRET)) return { role: 'service', uid: null, email: null };
  return { role: 'anon', uid: null, email: null };
}

export default async function main({ req, res, log, error }: FnContext): Promise<unknown> {
  const key = req.headers['x-appwrite-key'];
  if (!key) return res.json({ data: null, error: { code: 'XX000', message: 'function key missing', details: null, hint: null } }, 500);
  const { client, deps } = build(key);
  const trigger = req.headers['x-appwrite-trigger'];

  try {
    if (trigger === 'event') {
      const event = req.headers['x-appwrite-event'] ?? '';
      const user = (req.bodyJson ?? JSON.parse(req.bodyText || '{}')) as NewUser;
      if (/^users\.[^.]+\.create$/.test(event)) await userCreated(deps, user);
      else if (/^users\.[^.]+\.delete$/.test(event)) await userDeleted(deps, user.$id);
      return res.json({ ok: true, event });
    }
    if (trigger === 'schedule') {
      if (hasCaller(req.headers)) return res.json({ data: null, error: { code: '42501', message: 'permission denied', details: null, hint: null } }, 403);
      return res.json(await nightlyRun(deps, new TablesDB(client), new Storage(client), { log, warn: error }));
    }

    const caller = await callerFor(client, req.headers);
    let body: ApiRequest;
    try {
      body = JSON.parse(req.bodyText || '{}') as ApiRequest;
    } catch {
      return res.json({ data: null, error: { code: 'PGRST102', message: 'Empty or invalid json', details: null, hint: null } }, 400);
    }
    const out = await handle(body, caller, deps);
    if (body.kind === 'rpc' && body.fn === 'push_send' && out.status === 503) {
      reportPushFailure(apns !== null, error);
    }
    return res.json(out.body, out.status);
  } catch (e) {
    error(e instanceof Error ? `${e.message}\n${e.stack}` : String(e));
    return res.json({ data: null, error: { code: 'XX000', message: 'internal error', details: null, hint: null } }, 500);
  }
}
