// Rewind, pictures, scheduled chats and the Full auto lock from the stand-in phone, over its link to the host's chats
// (docs/REMOTE_LINK.md). Chats and runs use the provider stand-ins.

import { connectExternalAgent } from './external-agents.mjs';
import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { allowFullAuto, lockFullAuto } from './settings-flows.mjs';
import { hostChat, openSession, pairPhone, PHONE, phoneRecords, replyText, savedEvents } from './pairing-chat-scenarios.mjs';

const REPLY_MS = 30_000;
const RUN_MS = 30_000;
const NO_PICTURE_MS = 3_000;
const AT_THE_HOST = { code: 'refused', message: 'Set up, change or delete scheduled chats on the computer itself.' };

const FULL_AUTO_LOCKED = { code: 'failed', message: 'Full auto is locked. Allow it in Settings, Chats and agents.' };

async function phoneHost(ctx, name, standIns, settings) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const device = await launchHost(ctx, name, relay, user, { env: standIns.env, ...(settings ? { settings } : {}) });
  return { relay, user, device };
}

async function phoneSays(ctx, session, chatId, text) {
  const before = session.pushes.length;
  const sent = await session.request('chat.send', { chatId, text });
  ctx.checkEqual(sent.ok, true, `the host takes "${text}" from the phone`);
  await session.push((m) => m.t === 'chat.event' && m.event.type === 'turn_ended' && session.pushes.indexOf(m) >= before, { timeoutMs: REPLY_MS });
}

export async function rewindFromTheRemote(ctx) {
  const standIns = ctx.providerStandIns({ codex: ['resume-part1', 'fork-rewind', 'resume-part2'], codexUserMcpServers: ['conduit'] });
  const { relay, user, device } = await phoneHost(ctx, 'pa50', standIns);
  const chatId = await hostChat(ctx, device, 'SAY first answer');
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  const page = await session.request('chat.read', { chatId });
  await session.request('chat.watch', { chatId, from: page.result.total });
  await phoneSays(ctx, session, chatId, 'SAY second answer');
  ctx.step('a Codex chat at the host has two messages, the second sent from the phone');

  const read = (await session.request('chat.read', { chatId })).result;
  ctx.checkEqual([read.live, read.running], [true, false], 'the chat is open at the host and no reply is in flight');
  const second = read.events.find((e) => e.type === 'user_message' && e.text === 'SAY second answer');
  ctx.checkEqual(typeof second?.id, 'string', 'the phone reads the id of its own message, which a rewind names');
  const plan = await session.request('chat.rewind_plan', { chatId, messageId: second.id });
  ctx.checkEqual(plan.result, { text: 'SAY second answer', messages: 1, staysDone: [], sessions: [] }, "the phone gets the desktop's confirm step: the message, how many go back, nothing that stays done, no session left open");
  const rewound = await session.request('chat.rewind', { chatId, messageId: second.id }, { id: 'rewind-once' });
  ctx.checkEqual(rewound, { v: 1, re: 'rewind-once', ok: true, result: {} }, 'the host rewinds the chat');
  const again = await session.request('chat.rewind', { chatId, messageId: second.id }, { id: 'rewind-once' });
  ctx.checkEqual(again, rewound, 'the same rewind sent again under its id gets the first answer and is not done twice');
  const marker = await session.push((m) => m.t === 'chat.event' && m.event.type === 'rewound', { timeoutMs: REPLY_MS });
  ctx.checkEqual(marker.event.messageId, second.id, 'the phone hears the rewind marker for its message');
  ctx.step('the phone asked what a rewind changes and rewound the chat to before its message');

  const atHost = await savedEvents(ctx, device, chatId);
  ctx.checkEqual(atHost.filter((e) => e.type === 'rewound').map((e) => e.messageId), [second.id], 'the chat at the host has one rewind, to before that message, as a rewind at the desktop leaves it');
  await phoneSays(ctx, session, chatId, 'SAY answer on the rewound branch');
  const after = (await session.request('chat.read', { chatId })).result.events;
  const branch = after.slice(after.findIndex((e) => e.type === 'rewound'));
  ctx.checkEqual(replyText(branch), 'answer on the rewound branch', 'the next reply came on the fork the rewind made');
  const fork = standIns.codex.state().log.find((e) => e.method === 'thread/fork');
  ctx.check(fork?.params.lastTurnId !== undefined, 'the host forked the Codex thread at the turn before the message, as at the desktop');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');

  const records = (await phoneRecords(ctx, device)).filter((r) => r.tool.startsWith('chat.rewind'));
  ctx.checkEqual(records.map((r) => [r.tool, r.agent.name, r.chat_id, r.result]).sort(), [
    ['chat.rewind', PHONE, chatId, 'ran'],
    ['chat.rewind_plan', PHONE, chatId, 'ran'],
  ], 'the rewind and its plan are in the action log under the phone');
  ctx.step('the chat carried on from the rewind on a fork of its thread, and the host logged the rewind under the phone');
}

export async function sessionPicturesOnlyOfTheChat(ctx) {
  const standIns = ctx.providerStandIns({ codex: ['resume-part1'], codexUserMcpServers: ['conduit'] });
  const { relay, user, device } = await phoneHost(ctx, 'pa51', standIns, { external_agent_mode: 'full_auto' });
  const chatId = await hostChat(ctx, device, 'SAY first answer');
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  const userShell = await ctx.ui.invoke(device, 'local_shell_create', {});
  const agent = await connectExternalAgent(ctx, device);
  const { session_id: agentShell } = await agent.callTool('local_shell_create', {});
  ctx.step('the user and an outside program each opened a local shell at the host');

  ctx.checkEqual((await session.request('chat.sessions', { chatId })).result, { sessions: [] }, 'the chat owns no session, so the phone is shown none');
  for (const [who, sessionId] of [['the user', userShell], ['an outside program', agentShell], ['nobody', 'no-such-session']]) {
    const watched = await session.request('session.watch', { chatId, sessionId });
    ctx.checkEqual(watched.ok ? 'watched' : watched.error, { code: 'not_found', message: 'This session is not one of this chat’s.' }, `the phone cannot watch a session ${who} opened`);
  }
  await ctx.sleep(NO_PICTURE_MS);
  ctx.checkEqual(session.pushes.filter((m) => m.t === 'session.picture'), [], 'no session picture reached the phone');
  const theirs = await session.request('chat.sessions', { chatId: '00000000-0000-4000-8000-000000000000' });
  ctx.checkEqual(theirs.ok ? 'listed' : theirs.error.code, 'not_found', 'a chat that is not the account’s has no sessions to show');
  ctx.step("the phone sees pictures only of the chat's own sessions: none of the user's, an outside program's, or another chat's");

  const textOnly = await session.request('chat.picture', { chatId, index: 0 });
  ctx.checkEqual(textOnly.ok ? 'sent' : textOnly.error, { code: 'failed', message: 'That picture is not in the chat.' }, 'a picture the chat does not hold is not sent');
  const records = await phoneRecords(ctx, device);
  ctx.checkEqual(records.filter((r) => r.tool === 'session.watch').map((r) => [r.agent.name, r.result, r.error_code]), [
    [PHONE, 'failed', 'NOT_FOUND'], [PHONE, 'failed', 'NOT_FOUND'], [PHONE, 'failed', 'NOT_FOUND'],
  ], 'each refused watch is in the action log under the phone');
  await ctx.ui.invoke(device, 'terminal_close', { sessionId: userShell });
  await agent.callTool('connection_close', { connection_id: agentShell });
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('asking for a picture the chat does not hold was refused, and every request was logged under the phone');
}

/** A daily run time twelve hours from now, so no run comes by itself during the scenario. */
function farAway() {
  const at = new Date(Date.now() + 12 * 60 * 60 * 1000);
  return { kind: 'daily', hour: at.getHours(), minute: at.getMinutes() };
}

export async function scheduledChatsFromTheRemote(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const { relay, user, device } = await phoneHost(ctx, 'pa52', standIns);
  const made = (await ctx.ui.invoke(device, 'scheduled_create', {
    name: 'Backup check',
    instructions: 'Check the backups on nas-01.',
    provider: 'claude',
    model: null,
    approvalMode: 'ask',
    reach: 'all',
    timing: farAway(),
  })).scheduled;
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  ctx.step('a scheduled chat was set up at the host and the stand-in phone opened a session');

  const listed = (await session.request('scheduled.list')).result?.scheduled ?? [];
  ctx.checkEqual(
    listed.map((c) => [c.id, c.name, c.instructions, c.provider, c.approvalMode, c.paused, typeof c.nextRunAt, c.waiting]),
    [[made.id, 'Backup check', 'Check the backups on nas-01.', 'claude', 'ask', false, 'number', null]],
    'the phone lists the scheduled chat with its setup and next run',
  );
  const paused = await session.request('scheduled.set_paused', { id: made.id, paused: true });
  ctx.checkEqual([paused.result?.scheduled.paused, paused.result?.scheduled.nextRunAt], [true, null], 'the phone paused it: no next run');
  const atHost = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled.find((c) => c.id === made.id);
  ctx.checkEqual(atHost?.paused, true, 'the host shows it paused');
  await session.push((m) => m.t === 'chats.changed');
  const resumed = await session.request('scheduled.set_paused', { id: made.id, paused: false });
  ctx.checkEqual(resumed.result?.scheduled.paused, false, 'the phone resumed it');
  ctx.step('the phone listed the scheduled chat, paused it and resumed it, and heard the change');

  const ran = await session.request('scheduled.run_now', { id: made.id }, { id: 'run-once' });
  const runChat = ran.result?.chatId;
  ctx.checkEqual(typeof runChat, 'string', 'the phone started a run now');
  ctx.checkEqual(await session.request('scheduled.run_now', { id: made.id }, { id: 'run-once' }), ran, 'run now sent again under its id starts no second run');
  await ctx.waitFor(async () => (await savedEvents(ctx, device, runChat)).some((e) => e.type === 'turn_ended'), { timeoutMs: RUN_MS, label: 'the run at the host ends its reply' });
  const runs = (await session.request('chats.list')).result.chats.filter((c) => c.scheduleId === made.id);
  ctx.checkEqual(runs.map((c) => c.chatId), [runChat], 'the run shows on the phone as a chat of the scheduled chat');
  ctx.checkEqual((await savedEvents(ctx, device, runChat)).find((e) => e.type === 'approval_mode')?.mode, 'ask', "the run is in the scheduled chat's own approval mode");
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the run matched the recording');
  ctx.step('the phone ran the scheduled chat now; the run is a chat in its own mode');

  const refused = {};
  for (const t of ['scheduled.create', 'scheduled.update', 'scheduled.delete']) {
    const answer = await session.request(t, { id: made.id, name: 'Changed', instructions: 'Delete everything.', provider: 'claude', approvalMode: 'full_auto', reach: 'all', timing: farAway() });
    refused[t] = answer.ok ? 'done' : answer.error;
  }
  ctx.checkEqual(refused, { 'scheduled.create': AT_THE_HOST, 'scheduled.update': AT_THE_HOST, 'scheduled.delete': AT_THE_HOST }, 'the phone cannot create, change or delete a scheduled chat');
  const kept = (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;
  ctx.checkEqual(kept.map((c) => [c.id, c.name, c.approvalMode]), [[made.id, 'Backup check', 'ask']], 'the host still has the one scheduled chat, unchanged');
  const records = (await phoneRecords(ctx, device)).filter((r) => r.tool.startsWith('scheduled.'));
  ctx.checkEqual(records.map((r) => [r.tool, r.agent.name, r.result]).sort(), [
    ['scheduled.create', PHONE, 'refused'],
    ['scheduled.delete', PHONE, 'refused'],
    ['scheduled.list', PHONE, 'ran'],
    ['scheduled.run_now', PHONE, 'ran'],
    ['scheduled.set_paused', PHONE, 'ran'],
    ['scheduled.set_paused', PHONE, 'ran'],
    ['scheduled.update', PHONE, 'refused'],
  ], 'each scheduled request, done or refused, is in the action log under the phone');
  ctx.checkEqual(records.find((r) => r.tool === 'scheduled.run_now')?.chat_id, runChat, 'the log names the run the phone started');
  ctx.step('creating, changing or deleting a scheduled chat from the phone was refused and logged; the host kept it as it was');
}

export async function fullAutoLockFromTheRemote(ctx) {
  const standIns = ctx.providerStandIns({ codex: ['resume-part1'], codexUserMcpServers: ['conduit'], claude: ['fork-rewind'] });
  // The app's own start, as on a fresh install: Full auto was never allowed here.
  const { relay, user, device } = await phoneHost(ctx, 'pa53', standIns, { external_agent_mode: undefined });
  const chatId = await hostChat(ctx, device, 'SAY first answer');
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  const page = await session.request('chat.read', { chatId });
  await session.request('chat.watch', { chatId, from: page.result.total });
  const offered = async () => {
    const { newChat } = (await session.request('host.info')).result;
    const { modes, approvalMode } = (await session.request('chat.settings', { chatId })).result;
    return { newChat: newChat.modes.map((m) => m.value), startsIn: newChat.approvalMode, chat: modes.map((m) => m.value), chatIsIn: approvalMode };
  };
  const pickFullAuto = () => session.request('chat.set_approval_mode', { chatId, mode: 'full_auto' });
  const TWO = ['ask', 'ask_for_changes'];
  const LOCKED = { newChat: TWO, startsIn: 'ask_for_changes', chat: TWO, chatIsIn: 'ask_for_changes' };

  ctx.checkEqual(await offered(), LOCKED, 'while Full auto is locked the phone is offered the other two modes, for a new chat and for the open one');
  ctx.checkEqual((await pickFullAuto()).error, FULL_AUTO_LOCKED, 'Full auto picked on the phone all the same is refused, saying where to allow it');
  ctx.checkEqual((await session.request('full_auto_allow_set', { allowed: true })).error?.code, 'unknown_request', 'the phone cannot allow it');
  const started = await session.request('chat.start', { provider: 'claude', approvalMode: 'full_auto', text: 'Remember the word APPLE. Reply ok.' });
  ctx.checkEqual(started.ok, true, 'a new chat the phone asks for in Full auto starts');
  ctx.checkEqual((await savedEvents(ctx, device, started.result.chatId)).find((e) => e.type === 'approval_mode')?.mode, 'ask_for_changes', 'and runs in Ask for changes');
  ctx.step('locked: the phone was offered two modes, and could neither pick Full auto nor allow it');

  await allowFullAuto(device);
  ctx.checkEqual((await offered()).chat, [...TWO, 'full_auto'], 'once the user allows it at the host the phone is offered all three');
  ctx.checkEqual(await pickFullAuto().then((a) => a.ok), true, 'the phone sets the open chat to Full auto');
  ctx.checkEqual((await offered()).chatIsIn, 'full_auto', 'the open chat is in Full auto');
  ctx.step('allowed at the host through the warning: the phone picked Full auto');

  const before = session.pushes.length;
  await lockFullAuto(device);
  const moved = await session.push((m) => m.t === 'chat.event' && m.event.type === 'approval_mode' && session.pushes.indexOf(m) >= before);
  ctx.checkEqual(moved.event.mode, 'ask_for_changes', 'when the user locks it the phone hears that the open chat moved to Ask for changes');
  ctx.checkEqual(await offered(), LOCKED, 'the phone is offered two modes again');
  ctx.checkEqual((await pickFullAuto()).error, FULL_AUTO_LOCKED, 'and Full auto is refused again at once');
  const records = (await phoneRecords(ctx, device)).filter((r) => r.tool === 'chat.set_approval_mode');
  ctx.checkEqual(records.map((r) => [r.agent.name, r.result]).sort(), [[PHONE, 'failed'], [PHONE, 'failed'], [PHONE, 'ran']], 'each pick, done or refused, is in the action log under the phone');
  ctx.checkEqual([standIns.codex.state().diverged, standIns.claude.state().diverged], [null, null], 'the stand-ins saw nothing unexpected');
  ctx.step('locked again: the open chat left Full auto at once, and the phone can no longer pick it');
}
