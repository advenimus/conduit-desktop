// Push scenarios of the pairing suite: the paired phone says where it takes pushes and gets back the
// lookup credential its notification extensions join the relay with; a lookup reads one question on
// its own lane while the phone app's session stays open; the host pushes only while the user is away
// from it, and its question reaches the server's push sender (docs/REMOTE_LINK.md, Pushes to the
// phone; docs/RELAY.md, Lookups).

import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { rows, shiftBack, userDb } from './backend.mjs';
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
/** The server's push limit window (`push_send`, rate-limit.ts); a count is read only within one. */
const PUSH_WINDOW_S = 60;
/** HOLD_LOG in phone-push.ts. */
const HOLD_LOG = '[remote] holding a phone push while the user is at the computer';

/**
 * Pushes the host asked the server for, from the server's own count of the account's `push_send`
 * calls (its rate-limit row). `startPushCount` ends the row's window, so the next call opens a fresh
 * one at 1: each count covers only pushes since its start, and every count below is read within
 * seconds of its first push, far inside one window.
 */
const pushKey = (user) => createHash('sha256').update(`push:${user.id}`).digest('hex').slice(0, 32);

async function startPushCount(user) {
  const key = pushKey(user);
  await shiftBack('rate_limits', 'window_start', { key }, PUSH_WINDOW_S);
  return { key, windowStart: (await rows('rate_limits', { key }))[0]?.window_start ?? null };
}

async function pushesSince(mark) {
  const row = (await rows('rate_limits', { key: mark.key }))[0];
  return !row || row.window_start === mark.windowStart ? 0 : Number(row.hits);
}

async function waitPushes(ctx, mark, count, label) {
  await ctx.waitFor(async () => (await pushesSince(mark)) >= count, { timeoutMs: PUSH_MS, label });
  ctx.checkEqual(await pushesSince(mark), count, label);
}

const holds = (device) => fs.readFileSync(device.mainLog, 'utf8').split(HOLD_LOG).length - 1;

/** Asks while the user is at the host and waits for the host to say in its log that it held the push. */
async function askingHeld(ctx, device, agent) {
  const before = holds(device);
  const asked = await asking(ctx, device, agent);
  await ctx.waitFor(() => holds(device) > before, { timeoutMs: QUESTION_MS, label: 'the host holds the push' });
  return asked;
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
  let mark = await startPushCount(user);
  await deny(ctx, device, await askingHeld(ctx, device, agent));
  await stubSystemIdle(device, AWAY_SECONDS);
  const away = await asking(ctx, device, agent);
  await waitPushes(ctx, mark, 1, 'only the question asked while away is pushed; the one held and answered at the host sent nothing, not even its answer');
  ctx.step('a question held and answered while the user was at the host pushed nothing; one asked after three idle minutes was pushed');

  if (stackEnv().CONDUIT_APNS_KEY) {
    await ctx.waitFor(async () => (await rows('pairing_push', { pairing_id: kept.link })).length === 0, { timeoutMs: DROPPED_MS, label: 'APNs refuses the unknown device token' });
    ctx.step('the push reached APNs, which refused the unknown token, and the server dropped it');
  } else {
    ctx.step('APNs is not set up on this stack (appwrite/scripts/local-push.ts), so what reaches APNs is not checked here; the fixed texts are pinned by the server tests');
  }

  await stubSystemIdle(device, 0);
  mark = await startPushCount(user);
  await deny(ctx, device, away);
  await waitPushes(ctx, mark, 1, 'the answer to a pushed question is pushed while the user is at the host');
  mark = await startPushCount(user);
  const held = await askingHeld(ctx, device, agent);
  ctx.checkEqual(await pushesSince(mark), 0, 'a question the host held while the user is there is not pushed');
  await emitLockScreen(device);
  await waitPushes(ctx, mark, 1, 'the question still waiting is pushed once the screen locks');
  await deny(ctx, device, held);
  ctx.step('an answer to a pushed question went out at the host; a question held while the user was there was pushed when the screen locked');
}
