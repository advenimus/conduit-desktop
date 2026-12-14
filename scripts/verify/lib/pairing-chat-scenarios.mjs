// Chat scenarios of the pairing suite: the stand-in phone, once paired through the app's own Pair a
// remote, opens sessions on its link and reaches the host's chats (docs/REMOTE_LINK.md). Chats run
// on the provider stand-ins.

import { relayToken } from './backend.mjs';
import { agentActivity, agentActivityRows } from './agent-activity.mjs';
import { keptLink, openLinkSession } from './pairing-remote.mjs';
import { closePairDialog, launchHost, relayHealth, startScenarioRelay } from './pairing-flows.mjs';
import { confirmBoth, scanAndCompare } from './pairing-scenarios.mjs';
import { cancelSettings } from './settings-flows.mjs';

export const PHONE = 'Stand-in iPhone';
const NOTHING_WITHIN_MS = 1_500;
const HOST_BACK_MS = 45_000;
const REPLY_MS = 30_000;

/**
 * Pairs the stand-in phone with the host in the app and returns what the phone kept of the link.
 * `withApprovalKey: false` pairs it as a phone from before approval keys.
 */
export async function pairPhone(ctx, relay, user, device, opts = {}) {
  const { phone } = await scanAndCompare(ctx, relay, user, device, PHONE, opts);
  const linked = await confirmBoth(device, phone);
  ctx.checkEqual(linked?.t, 'linked', 'the stand-in phone paired');
  await closePairDialog(device, 'Done');
  await cancelSettings(device);
  await phone.close();
  ctx.step('paired the stand-in phone through Settings, Paired phones');
  return keptLink(phone, linked);
}

export async function openSession(ctx, relay, user, kept) {
  const token = await relayToken(user, kept.link);
  const session = await openLinkSession(relay.url, { token, kept, peerTimeoutMs: HOST_BACK_MS });
  ctx.onClose('stand-in phone session', () => session.close());
  return session;
}

const silent = (promise) => promise.then(() => false, () => true);

/** Runs a chat at the host the way its window does, and waits for the reply to end. */
export async function hostChat(ctx, device, text) {
  const { chatId } = await ctx.ui.invoke(device, 'chat_start', { provider: 'codex' });
  await ctx.ui.invoke(device, 'chat_send', { chatId, text });
  await ctx.waitFor(async () => (await savedEvents(ctx, device, chatId)).some((e) => e.type === 'turn_ended'), { timeoutMs: REPLY_MS, label: 'the reply at the host ends' });
  return chatId;
}

export async function savedEvents(ctx, device, chatId) {
  return (await ctx.ui.invoke(device, 'chat_saved_read', { chatId })).chat?.events ?? [];
}

export const replyText = (events) => events.filter((e) => e.type === 'text_delta').map((e) => e.text).join('').trim();

export async function phoneRecords(ctx, device) {
  const { page } = await agentActivity(device);
  return page.items.filter((r) => r.agent.caller === 'remote');
}

export async function hostReconnectsAfterADrop(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa10', relay, user);
  const kept = await pairPhone(ctx, relay, user, device);

  const first = await openSession(ctx, relay, user, kept);
  const info = await first.request('host.info');
  ctx.checkEqual([info.ok, typeof info.result?.hostName], [true, 'string'], 'the host answers the paired phone on its own link');
  ctx.step(`the phone opened a session on its link; the host answered as ${info.result.hostName}`);

  await relay.stop();
  await first.remote.whenClosed();
  ctx.step('the relay went away, taking both sides of the link with it');
  const back = await startScenarioRelay(ctx, { RELAY_PORT: String(relay.port) });
  await ctx.waitFor(async () => (await relayHealth(back)).sockets >= 1, { timeoutMs: HOST_BACK_MS, label: 'the host joins the relay again by itself' });
  ctx.step('the relay came back at the same address and the host joined it again with no help');

  const second = await openSession(ctx, back, user, kept);
  const listed = await second.request('chats.list');
  ctx.checkEqual(listed.ok, true, 'the phone reaches the host again with a new session');
  ctx.step('the phone opened a new session and the host answered');

  second.resend(first.sentFrames()[0]);
  ctx.checkEqual(await silent(second.request('chats.list', undefined, { timeoutMs: NOTHING_WITHIN_MS })), true, 'a frame from the earlier session ends this one: nothing more is answered on it');
  const third = await openSession(ctx, back, user, kept);
  ctx.checkEqual((await third.request('chats.list')).ok, true, 'the phone starts a new session and is answered');
  ctx.step('a frame from the earlier session was refused and ended the session; a fresh one works');
}

export async function readAChatAndSend(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ codex: ['resume-part1'], codexUserMcpServers: ['conduit'] });
  const device = await launchHost(ctx, 'pa11', relay, user, { env: standIns.env });
  const chatId = await hostChat(ctx, device, 'SAY first answer');
  ctx.step('a Codex chat ran at the host and got its first reply');

  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  const list = await session.request('chats.list');
  const row = list.result?.chats.find((c) => c.chatId === chatId);
  ctx.checkEqual([row?.title, row?.provider, row?.activity, row?.questions], ['SAY first answer', 'codex', 'idle', 0], "the phone lists the host's chat with what it is doing");
  ctx.checkEqual(list.result.needsYou, [], 'nothing waits on the user');
  const page = await session.request('chat.read', { chatId });
  const events = page.result?.events ?? [];
  ctx.checkEqual(events.find((e) => e.type === 'user_message')?.text, 'SAY first answer', 'the phone reads the message');
  ctx.checkEqual(replyText(events), 'first answer', "the phone reads the agent's reply");
  ctx.step(`the phone listed the chat and read its ${page.result.total} events`);

  const watched = await session.request('chat.watch', { chatId, from: page.result.total });
  ctx.checkEqual(watched.result, { total: page.result.total }, 'the phone watches the chat from its end');
  const sent = await session.request('chat.send', { chatId, text: 'SAY second answer' });
  ctx.checkEqual(sent.ok, true, 'the host takes the message');
  await session.push((m) => m.t === 'chat.event' && m.event.type === 'turn_ended', { timeoutMs: REPLY_MS });
  const pushed = session.pushes.filter((m) => m.t === 'chat.event');
  ctx.checkEqual(pushed.map((m) => m.index), pushed.map((_, i) => page.result.total + i), 'each new event comes once, in order, numbered after the ones read');
  ctx.checkEqual(pushed.find((m) => m.event.type === 'user_message')?.event.text, 'SAY second answer', 'the message shows on the phone as sent');
  ctx.checkEqual(replyText(pushed.map((m) => m.event)), 'second answer', 'the reply comes to the phone as it is saved');
  ctx.step('the phone sent a message and watched the reply come in');

  const atHost = await savedEvents(ctx, device, chatId);
  ctx.checkEqual(atHost.filter((e) => e.type === 'user_message').map((e) => e.text), ['SAY first answer', 'SAY second answer'], 'the message is in the chat at the host');
  await session.push((m) => m.t === 'chats.changed');
  const records = await phoneRecords(ctx, device);
  ctx.checkEqual(
    records.map((r) => [r.tool, r.agent.name, r.agent.self_declared, r.result]).sort(),
    [['chat.read', PHONE, false, 'ran'], ['chat.send', PHONE, false, 'ran'], ['chat.watch', PHONE, false, 'ran'], ['chats.list', PHONE, false, 'ran']],
    "the host's action log names the paired phone for each request",
  );
  ctx.checkEqual(records.find((r) => r.tool === 'chat.send')?.chat_id, chatId, 'the log names the chat the message went to');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('the host shows the message, told the phone its list changed, and logged each request under the phone');
}

export async function startAChatWithModeAndReach(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ codex: ['resume-part1'], codexUserMcpServers: ['conduit'] });
  const device = await launchHost(ctx, 'pa12', relay, user, { env: standIns.env });
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));

  const info = await session.request('host.info');
  const vaults = info.result?.newChat.vaults ?? [];
  ctx.checkEqual(vaults.length, 1, 'the phone is offered the one vault open at the host');
  ctx.checkEqual(info.result.newChat.providers, ['claude', 'codex'], 'the phone is offered both providers');
  ctx.step(`the host offers ${vaults[0].name} to limit a new chat to, and starts in ${info.result.newChat.approvalMode} unless told`);

  const refusals = {
    closedVault: await session.request('chat.start', { provider: 'codex', reach: ['not-an-open-vault'], text: 'SAY first answer' }),
    badMode: await session.request('chat.start', { provider: 'codex', approvalMode: 'yolo', text: 'SAY first answer' }),
    badProvider: await session.request('chat.start', { provider: 'gemini', text: 'SAY first answer' }),
    continueFrom: await session.request('chat.start', { provider: 'codex', continueFrom: 'an-older-phone-chat', text: 'SAY first answer' }),
  };
  ctx.checkEqual(
    Object.fromEntries(Object.entries(refusals).map(([k, r]) => [k, r.ok ? 'started' : r.error.message])),
    {
      closedVault: 'That vault is not open.',
      badMode: 'That is not an approval mode.',
      badProvider: 'Unknown chat provider.',
      continueFrom: 'A chat keeps its provider. Start a new chat instead.',
    },
    'a new chat is refused as New chat refuses it: a vault not open, a mode or provider that does not exist, or a chat to go on from as older phones sent',
  );
  ctx.checkEqual((await ctx.ui.invoke(device, 'chat_list')).chats, [], 'nothing was started');
  ctx.step('a new chat reaching a vault that is not open, in an unknown mode, on an unknown provider or going on from another chat was refused');

  const started = await session.request('chat.start', { provider: 'codex', approvalMode: 'ask', reach: [vaults[0].id], text: 'SAY first answer' });
  const chatId = started.result?.chatId;
  ctx.checkEqual(typeof chatId, 'string', 'the host started the chat');
  await ctx.waitFor(async () => (await savedEvents(ctx, device, chatId)).some((e) => e.type === 'turn_ended'), { timeoutMs: REPLY_MS, label: 'the first reply ends' });
  const events = await savedEvents(ctx, device, chatId);
  ctx.checkEqual(events.find((e) => e.type === 'approval_mode')?.mode, 'ask', 'the chat runs in the mode the phone chose');
  ctx.checkEqual(events.find((e) => e.type === 'vault_reach')?.reach, { kind: 'chosen', vaults: vaults.map(({ id, name }) => ({ id, name })) }, 'the chat reaches only the vault the phone chose');
  ctx.checkEqual(replyText(events), 'first answer', 'the first message got its reply');
  ctx.checkEqual((await ctx.ui.invoke(device, 'chat_approval_mode_last')).mode, 'ask', 'the mode is remembered as the one used last, as from New chat');
  const row = (await session.request('chats.list')).result?.chats.find((c) => c.chatId === chatId);
  ctx.checkEqual(row?.title, 'SAY first answer', 'the new chat is in the phone’s list');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('the phone started a chat in Ask, limited to the open vault, and it ran at the host');
}

export async function noHandTakeover(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, 'pa13', relay, user);
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));

  const asked = {};
  for (const t of ['session.take_over', 'session.hand_back', 'session.type', 'approval.answer']) {
    const answer = await session.request(t, { sessionId: 'any-session', text: 'ls' });
    asked[t] = answer.ok ? 'served' : answer.error.code;
  }
  ctx.checkEqual(
    asked,
    { 'session.take_over': 'unknown_request', 'session.hand_back': 'unknown_request', 'session.type': 'unknown_request', 'approval.answer': 'unknown_request' },
    'the host takes no request to take over, drive or hand back a session, or to answer a question',
  );
  ctx.checkEqual((await session.request('host.info')).ok, true, 'the session goes on after a refused request');
  const records = await phoneRecords(ctx, device);
  ctx.checkEqual(
    records.filter((r) => r.result === 'refused').map((r) => [r.tool, r.error_code]).sort(),
    Object.keys(asked).map((t) => [t, 'UNKNOWN_REQUEST']).sort(),
    'each refused request is in the action log under the phone',
  );
  const rows = await agentActivityRows(device);
  const takeOver = rows.find((r) => r.includes('Session take over')) ?? null;
  ctx.checkEqual((takeOver?.includes(`${PHONE} (paired phone)`) && takeOver.includes('Blocked')) ?? rows, true, 'Agent activity shows the refused take-over under the paired phone');
  await ctx.shot(device, 'remote-requests-in-agent-activity');
  ctx.step('every request to take over a session was refused and logged under the paired phone');
}
