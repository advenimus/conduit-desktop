// Approval scenarios of the pairing suite: the stand-in phone answers questions an outside program's
// calls raise at the host, bound to the question's id, its exact call and an offer that expires, and
// allows an always-ask question only with its approval key's signature over that offer
// (docs/REMOTE_LINK.md, Answering a question).

import crypto from 'node:crypto';
import { agentActivity, agentActivityRows } from './agent-activity.mjs';
import { pendingQuestions } from './approval-flows.mjs';
import { connectExternalAgent } from './external-agents.mjs';
import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone, PHONE, phoneRecords } from './pairing-chat-scenarios.mjs';
import { signedAnswer } from './pairing-remote.mjs';

const SECRET = 'verify-phone-reveal-secret-7741';
const NORMAL_OFFER_MS = 600_000;
const ALWAYS_ASK_OFFER_MS = 120_000;
const QUESTION_MS = 15_000;
const CALL_MS = 15_000;
const ALREADY = { code: 'already_answered', message: 'Already answered.' };

/** A host where an outside program's Act call asks (Ask for changes), with the stand-in phone paired and in session. */
async function hostWithPhone(ctx, name, pairing = {}) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, name, relay, user, { settings: { external_agent_mode: 'ask_for_changes' } });
  const kept = await pairPhone(ctx, relay, user, device, pairing);
  const session = await openSession(ctx, relay, user, kept);
  const agent = await connectExternalAgent(ctx, device);
  return { device, session, agent, kept };
}

/** Starts `call` and waits until its question waits at the host; returns the running call and the question. */
async function asking(ctx, device, call) {
  const before = new Set((await pendingQuestions(device)).map((q) => q.request_id));
  const running = Promise.resolve().then(call);
  running.catch(() => {});
  const question = await ctx.waitFor(async () => (await pendingQuestions(device)).find((q) => !before.has(q.request_id)) ?? null, {
    timeoutMs: QUESTION_MS,
    label: 'the call asks at the host',
  });
  return { running, question };
}

async function listedQuestion(session, requestId) {
  const list = await session.request('chats.list');
  return list.result?.needsYou.find((q) => q.requestId === requestId) ?? null;
}

const bound = (q, over = {}) => ({ requestId: q.requestId, call: q.call, offer: q.offer.id, ...over });
/** The same tag with its first character changed, never to itself (a tag starts with any base64url character). */
const otherTag = (tag) => `${tag[0] === 'x' ? 'y' : 'x'}${tag.slice(1)}`;
const errorOf = (answer) => (answer.ok ? 'taken' : answer.error);
const STILL_WAITING_MS = 1_500;
const within = (running, ms) => Promise.race([running, new Promise((r) => setTimeout(() => r('still waiting'), ms))]);
const settled = (running) => within(running, CALL_MS);
const stillWaiting = (running) => within(running, STILL_WAITING_MS);

export async function approveFromTheRemote(ctx) {
  const { device, session, agent } = await hostWithPhone(ctx, 'pa30');
  const { running, question } = await asking(ctx, device, () => agent.callToolRaw('local_shell_create', {}));
  const shown = await listedQuestion(session, question.request_id);
  ctx.checkEqual(
    [shown?.kind, shown?.choices, shown?.agentName, shown?.selfDeclared, shown?.detail.tool, shown?.offer.expiresInMs, typeof shown?.call],
    ['normal', question.choices, agent.name, true, 'local_shell_create', NORMAL_OFFER_MS, 'string'],
    'the phone lists the question with the call it asks about and an offer that lasts ten minutes',
  );
  ctx.step(`the outside program's call asked at the host; the phone listed it with an offer for ${shown.offer.expiresInMs / 60_000} minutes`);

  const refused = { code: 'refused', message: 'That answer is not for this question.' };
  const wrong = {
    otherId: errorOf(await session.request('question.answer', bound(shown, { requestId: 'not-this-question', choice: 'once' }))),
    otherCall: errorOf(await session.request('question.answer', bound(shown, { call: otherTag(shown.call), choice: 'once' }))),
    unknownOffer: errorOf(await session.request('question.answer', bound(shown, { offer: 'never-offered', choice: 'once' }))).code,
  };
  ctx.checkEqual(wrong, { otherId: refused, otherCall: refused, unknownOffer: 'expired' }, 'the host refuses an answer for another id, another call, or with an offer it never made');
  ctx.checkEqual((await pendingQuestions(device)).map((q) => q.request_id), [question.request_id], 'the question still waits at the host');
  ctx.checkEqual(await stillWaiting(running), 'still waiting', 'the agent still waits');
  ctx.step('answers for another id, another call or an unknown offer were refused; the question kept waiting');

  const taken = await session.request('question.answer', bound(shown, { choice: 'once' }));
  ctx.checkEqual([taken.ok, taken.result], [true, {}], 'the host takes the bound answer');
  const result = await settled(running);
  ctx.checkEqual(result.isError, false, `the agent's call ran once allowed from the phone: ${String(result.text).slice(0, 160)}`);
  ctx.checkEqual(await pendingQuestions(device), [], 'nothing waits at the host');
  await session.push((m) => m.t === 'chats.changed');
  ctx.step('the phone allowed it once with one tap; the agent went on and the phone heard its list changed');

  const answers = (await phoneRecords(ctx, device)).filter((r) => r.tool === 'question.answer');
  ctx.checkEqual(
    answers.map((r) => [r.result, r.error_code, r.approval]).sort(),
    [['ran', null, 'once'], ['refused', 'EXPIRED', 'not_asked'], ['refused', 'REFUSED', 'not_asked'], ['refused', 'REFUSED', 'not_asked']],
    'each answer from the phone is in the action log under the phone, the one taken with its choice',
  );
  const { page } = await agentActivity(device);
  const call = page.items.find((r) => r.tool === 'local_shell_create');
  ctx.checkEqual([call?.agent.name, call?.result, call?.approval], [agent.name, 'ran', 'once'], "the agent's own record says it was allowed once");
  const rows = await agentActivityRows(device);
  const row = rows.find((r) => r.includes('Answered a question') && r.includes('Allowed')) ?? null;
  ctx.checkEqual(row?.includes(`${PHONE} (paired phone)`) ?? rows, true, 'Agent activity shows the answer under the paired phone');
  ctx.step('the action log names the phone for each answer and the agent call says it was allowed once');
}

export async function firstAnswerWins(ctx) {
  const { device, session, agent } = await hostWithPhone(ctx, 'pa31');

  const atHost = await asking(ctx, device, () => agent.callToolRaw('local_shell_create', {}));
  const shownFirst = await listedQuestion(session, atHost.question.request_id);
  await ctx.ui.invoke(device, 'approval_respond', { request_id: atHost.question.request_id, choice: 'deny' });
  const late = await session.request('question.answer', bound(shownFirst, { choice: 'once' }));
  ctx.checkEqual(errorOf(late), ALREADY, 'the phone is told the question was already answered');
  ctx.checkEqual(errorOf(await session.request('question.get', { requestId: atHost.question.request_id })), ALREADY, 'fetching it again says the same');
  ctx.checkEqual((await settled(atHost.running)).isError, true, 'the agent got the Deny given at the host');
  ctx.step('answered Deny at the host first: the phone was told "Already answered" and the Deny stood');

  const onPhone = await asking(ctx, device, () => agent.callToolRaw('local_shell_create', {}));
  const shownSecond = await listedQuestion(session, onPhone.question.request_id);
  const taken = await session.request('question.answer', bound(shownSecond, { choice: 'deny', note: 'not from here' }));
  ctx.checkEqual(taken.ok, true, 'the phone answered first');
  let hostSaid = 'taken';
  try {
    await ctx.ui.invoke(device, 'approval_respond', { request_id: onPhone.question.request_id, choice: 'once' });
  } catch (err) {
    hostSaid = String(err?.message ?? err);
  }
  ctx.check(hostSaid.includes('already answered'), `the host's answer after the phone's is refused: ${hostSaid}`);
  const denied = await settled(onPhone.running);
  ctx.check(denied.isError && denied.text.includes('not from here'), `the agent got the phone's Deny with its note: ${String(denied.text).slice(0, 200)}`);
  ctx.checkEqual(await pendingQuestions(device), [], 'nothing waits at the host');
  ctx.step('answered Deny on the phone first: the host was told it was already answered and the agent got the phone’s note');
}

const NOT_VERIFIED = { code: 'not_verified', message: 'Confirm it is you on your phone to allow this.' };

export async function revealGoesToTheAgent(ctx) {
  const { device, session, agent, kept } = await hostWithPhone(ctx, 'pa32');
  const cred = await ctx.flows.addEntry(device, { name: 'pa32 admin login', entry_type: 'credential', host: null, port: null, username: 'admin', password: SECRET });
  const reveal = () => agent.callToolRaw('credential_read', { credential_id: cred.id, reveal: true, purpose: 'verify phone reveal' });
  const { running, question } = await asking(ctx, device, reveal);
  const shown = await listedQuestion(session, question.request_id);
  ctx.checkEqual(
    [shown?.kind, shown?.choices, shown?.detail.type, shown?.detail.target_name, shown?.offer.expiresInMs, typeof shown?.offer.nonce, typeof shown?.offer.expiresAt],
    ['always_ask', ['once', 'deny'], 'reveal', cred.name, ALWAYS_ASK_OFFER_MS, 'string', 'number'],
    'the phone lists the reveal as always-ask, naming the credential, with an offer that lasts two minutes and carries a nonce and its expiry',
  );

  const unsigned = await session.request('question.answer', bound(shown, { choice: 'once' }));
  ctx.checkEqual(errorOf(unsigned), NOT_VERIFIED, 'allowing it with no signature is refused');
  const claimed = await session.request('question.answer', bound(shown, { choice: 'once', verified: 'biometry' }));
  ctx.checkEqual(errorOf(claimed), NOT_VERIFIED, 'saying Face ID was used, with no signature, is refused');
  ctx.checkEqual(await stillWaiting(running), 'still waiting', 'the agent still waits');
  ctx.step('allowing the reveal with no signature, or only claiming Face ID, was refused');

  const fresh = await session.request('question.get', { requestId: question.request_id });
  ctx.checkEqual([fresh.ok, fresh.result?.call === shown.call, fresh.result?.offer.id !== shown.offer.id], [true, true, true], 'fetching it again gives the same call with a fresh offer');
  const otherOffer = await session.request('question.answer', bound(fresh.result, { choice: 'once', sig: signedAnswer(kept, shown, 'once') }));
  ctx.checkEqual(errorOf(otherOffer), NOT_VERIFIED, 'a signature over the earlier offer does not allow the fresh one');
  const otherKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const notThePhone = await session.request('question.answer', bound(fresh.result, { choice: 'once', sig: signedAnswer(kept, fresh.result, 'once', { key: otherKey }) }));
  ctx.checkEqual(errorOf(notThePhone), NOT_VERIFIED, 'a signature by a key the phone did not pair with is refused');
  ctx.checkEqual(await stillWaiting(running), 'still waiting', 'the agent still waits');
  ctx.step('a signature over another offer, or by another key, was refused');

  const taken = await session.request('question.answer', bound(fresh.result, { choice: 'once', sig: signedAnswer(kept, fresh.result, 'once') }));
  ctx.checkEqual([taken.ok, taken.result], [true, {}], 'the host takes the answer signed by the phone’s approval key, and sends back nothing of the secret');
  const result = await settled(running);
  ctx.checkEqual([result.isError, result.data?.password], [false, SECRET], 'the agent got the value');
  ctx.step('fetched it fresh and allowed it with the phone’s signature; the value went to the agent');

  await session.request('chats.list');
  const everything = JSON.stringify(session.received);
  ctx.checkEqual(everything.includes(SECRET), false, `no message the phone got holds the value (${session.received.length} messages)`);
  const answers = (await phoneRecords(ctx, device)).filter((r) => r.tool === 'question.answer');
  const refused = ['refused', 'NOT_VERIFIED', 'not_asked'];
  ctx.checkEqual(answers.map((r) => [r.result, r.error_code, r.approval]).sort(), [['ran', null, 'once'], refused, refused, refused, refused], 'every answer is in the log under the phone');
  ctx.step('no message the phone got held the value; every answer is logged under the phone');
}

export async function alwaysAskNeedsPairingAgain(ctx) {
  const { device, session, agent, kept } = await hostWithPhone(ctx, 'pa33', { withApprovalKey: false });
  ctx.checkEqual(kept.approvalKey, null, 'the stand-in paired as a phone from before approval keys');
  const cred = await ctx.flows.addEntry(device, { name: 'pa33 admin login', entry_type: 'credential', host: null, port: null, username: 'admin', password: SECRET });
  const reveal = () => agent.callToolRaw('credential_read', { credential_id: cred.id, reveal: true, purpose: 'verify pair again' });
  const asked = await asking(ctx, device, reveal);
  const shown = await listedQuestion(session, asked.question.request_id);
  const anyKey = crypto.generateKeyPairSync('ec', { namedCurve: 'P-256' }).privateKey;
  const allowed = await session.request('question.answer', bound(shown, { choice: 'once', sig: signedAnswer(kept, shown, 'once', { key: anyKey }) }));
  ctx.checkEqual(errorOf(allowed), { code: 'not_verified', message: 'Pair again to approve this from your phone.' }, 'allowing an always-ask question asks the phone to pair again');
  ctx.checkEqual(await stillWaiting(asked.running), 'still waiting', 'the agent still waits');
  const denied = await session.request('question.answer', bound(shown, { choice: 'deny' }));
  ctx.checkEqual(denied.ok, true, 'Deny needs no signature');
  ctx.checkEqual((await settled(asked.running)).isError, true, 'the agent got the Deny');
  ctx.step('a phone paired without an approval key was asked to pair again to allow a reveal; its Deny was taken');

  const normal = await asking(ctx, device, () => agent.callToolRaw('local_shell_create', {}));
  const listed = await listedQuestion(session, normal.question.request_id);
  const taken = await session.request('question.answer', bound(listed, { choice: 'once' }));
  ctx.checkEqual(taken.ok, true, 'a normal question still takes one tap from that phone');
  ctx.checkEqual((await settled(normal.running)).isError, false, 'the agent went on');
  ctx.step('a normal question from the same phone was allowed with one tap');
}
