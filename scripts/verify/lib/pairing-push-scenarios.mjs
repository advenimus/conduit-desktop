// Push scenarios of the pairing suite: the paired phone says where it takes pushes and gets back the
// lookup credential its notification extensions join the relay with; a lookup reads one question on
// its own lane while the phone app's session stays open; the host pushes only while the user is away
// from it, and its question reaches the server's push sender (docs/REMOTE_LINK.md, Pushes to the
// phone; docs/RELAY.md, Lookups).

import { createHash } from 'node:crypto';
import { rows, userDb } from './backend.mjs';
import { emitLockScreen, stubSystemIdle } from './lifecycle-flows.mjs';
import { pendingQuestions } from './approval-flows.mjs';
import { stackEnv } from './appwrite-stack.mjs';
import { connectExternalAgent } from './external-agents.mjs';
import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone, PHONE, phoneRecords } from './pairing-chat-scenarios.mjs';
import { openLinkSession } from './pairing-remote.mjs';

/** A well-formed APNs device token no phone has: APNs refuses it, which is how the server is seen to send. */
const UNKNOWN_DEVICE_TOKEN = 'f0'.repeat(32);
const QUESTION_MS = 15_000;
const DROPPED_MS = 20_000;
const ALREADY = { code: 'already_answered', message: 'Already answered.' };
/** System idle time from which the host counts the user as away (AWAY_AFTER_SECONDS in phone-push.ts). */
const AWAY_SECONDS = 180;
const PUSH_MS = 15_000;

/** How many pushes the host asked the server for this minute: the server's own count of `push_send` calls for the account. */
async function pushesAsked(user) {
  const key = createHash('sha256').update(`push:${user.id}`).digest('hex').slice(0, 32);
  return Number((await rows('rate_limits', { key }))[0]?.hits ?? 0);
}

async function waitPushes(ctx, user, count, label) {
  await ctx.waitFor(async () => (await pushesAsked(user)) >= count, { timeoutMs: PUSH_MS, label });
  ctx.checkEqual(await pushesAsked(user), count, label);
}

async function deny(ctx, device, { running, question }) {
  await ctx.ui.invoke(device, 'approval_respond', { request_id: question.request_id, choice: 'deny' });
  await running.catch(() => {});
}

async function hostWithPhone(ctx, name) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, name, relay, user, { settings: { external_agent_mode: 'ask_for_changes' } });
  const kept = await pairPhone(ctx, relay, user, device);
  const session = await openSession(ctx, relay, user, kept);
  const agent = await connectExternalAgent(ctx, device);
  return { relay, user, device, kept, session, agent };
}

async function registerPush(user, kept) {
  const db = await userDb(user);
  const { data, error } = await db.rpc('pairing_push_register', { p_id: kept.link, p_device_token: UNKNOWN_DEVICE_TOKEN, p_kinds: ['needs', 'replied', 'done'] });
  if (error) throw new Error(`pairing_push_register failed: ${error.code} ${error.message}`);
  return data;
}

async function asking(ctx, device, agent) {
  const running = agent.callToolRaw('local_shell_create', {});
  running.catch(() => {});
  const question = await ctx.waitFor(async () => (await pendingQuestions(device))[0] ?? null, { timeoutMs: QUESTION_MS, label: 'the call asks at the host' });
  return { running, question };
}

export async function lookupBesideTheApp(ctx) {
  const { relay, user, device, kept, session, agent } = await hostWithPhone(ctx, 'pa60');
  const registered = await registerPush(user, kept);
  ctx.checkEqual(typeof registered?.lookup?.credential, 'string', 'the server hands the paired phone a lookup credential for this pairing');
  ctx.step('the phone said where it takes pushes and got its lookup credential back');

  const { question } = await asking(ctx, device, agent);
  const lookup = await openLinkSession(relay.url, { token: registered.lookup.credential, kept, role: 'lookup' });
  ctx.onClose('lookup session', () => lookup.close());
  const looked = await lookup.request('question.get', { requestId: question.request_id });
  ctx.checkEqual(
    [looked.ok, looked.result?.requestId, looked.result?.detail?.tool, 'call' in (looked.result ?? {}), 'offer' in (looked.result ?? {})],
    [true, question.request_id, 'local_shell_create', false, false],
    'the lookup reads the waiting question, without its call tag or an offer to answer it',
  );
  const listed = await session.request('chats.list');
  ctx.checkEqual(
    [session.remote.closedWith(), listed.ok, listed.result?.needsYou.some((q) => q.requestId === question.request_id)],
    [null, true, true],
    "the phone app's own session stays open beside the lookup and still lists the question",
  );
  ctx.step("press and hold's lookup read the question on its own lane; the app's session was not replaced");

  const refused = await lookup.request('chats.list');
  ctx.checkEqual([refused.ok, refused.error?.code], [false, 'refused'], 'a lookup can read nothing but the one question');
  await ctx.ui.invoke(device, 'approval_respond', { request_id: question.request_id, choice: 'deny' });
  ctx.checkEqual((await lookup.request('question.get', { requestId: question.request_id })).error, ALREADY, 'once answered at the host, the lookup is told "Already answered"');
  ctx.step('the lookup could not list chats, and said "Already answered" once the host answered');

  const looks = (await phoneRecords(ctx, device)).filter((r) => r.tool === 'question.get');
  ctx.checkEqual(looks.length >= 2, true, `each look is in the action log under the phone (${PHONE})`);
  ctx.step('the action log names the phone for each look');
}

export async function hostPushesThroughTheServer(ctx) {
  const { user, device, kept, agent } = await hostWithPhone(ctx, 'pa61');
  await registerPush(user, kept);
  ctx.checkEqual((await rows('pairing_push', { pairing_id: kept.link })).length, 1, 'the server keeps where the phone takes pushes for this pairing');

  // The launcher fixes the system idle time at 0: the user is at the host until the scenario says otherwise.
  await deny(ctx, device, await asking(ctx, device, agent));
  await stubSystemIdle(device, AWAY_SECONDS);
  const away = await asking(ctx, device, agent);
  await waitPushes(ctx, user, 1, 'only the question asked while away is pushed; the one asked and answered at the host sent nothing, not even its answer');
  ctx.step('a question asked and answered while the user was at the host pushed nothing; one asked after three idle minutes was pushed');

  if (stackEnv().CONDUIT_APNS_KEY) {
    await ctx.waitFor(async () => (await rows('pairing_push', { pairing_id: kept.link })).length === 0, { timeoutMs: DROPPED_MS, label: 'APNs refuses the unknown device token' });
    ctx.step('the push reached APNs, which refused the unknown token, and the server dropped it');
  } else {
    ctx.step('APNs is not set up on this stack (appwrite/scripts/local-push.ts), so what reaches APNs is not checked here; the fixed texts are pinned by the server tests');
  }

  await stubSystemIdle(device, 0);
  await deny(ctx, device, away);
  await waitPushes(ctx, user, 2, 'the answer to a pushed question is pushed while the user is at the host');
  const held = await asking(ctx, device, agent);
  ctx.checkEqual(await pushesAsked(user), 2, 'a question that starts waiting while the user is at the host is not pushed');
  await emitLockScreen(device);
  await waitPushes(ctx, user, 3, 'the question still waiting is pushed once the screen locks');
  await deny(ctx, device, held);
  ctx.step('an answer to a pushed question went out at the host; a question held while the user was there was pushed when the screen locked');
}
