// Waiting messages on a paired phone (docs/REMOTE_LINK.md, Waiting messages): a phone that shows the
// list has the same one as the host's window, each acting on it; a phone from before the list hears
// nothing of it and is answered as before. The chats run in the host's window, on the Claude stand-in.

import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone } from './pairing-chat-scenarios.mjs';
import { FIRST, PROMPT, SECOND, THIRD, TOGETHER } from './chat-waiting-scenarios.mjs';
import { CHAT, STOP, addWaiting, allowOnce, askUntilQuestion, claudeReceived, outcomes, press, pressInRow, showNewChat, staysQuiet, story, waitForReplies, waitForWaiting } from './chat-waiting.mjs';

const REPLY = 'ok';
const RUNNING = 'Wait for the reply before sending another message.';

/** A host with a Claude chat in its window whose reply waits on a question, and a paired phone's session. */
async function hostAndPhone(ctx, name, tapes) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ claude: tapes });
  const device = await launchHost(ctx, name, relay, user, { env: standIns.env });
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  const chatId = await chatOnAQuestion(ctx, device);
  return { device, session, standIns, chatId };
}

/** Starts a chat in the window and waits for its question; resolves with its id. */
async function chatOnAQuestion(ctx, device) {
  const before = new Set((await ctx.ui.invoke(device, 'chat_list')).chats.map((c) => c.chatId));
  await showNewChat(ctx, device, 'Claude');
  await askUntilQuestion(ctx, device, PROMPT);
  return ctx.waitFor(async () => (await ctx.ui.invoke(device, 'chat_list')).chats.find((c) => !before.has(c.chatId))?.chatId, { label: 'the chat in the list of the host' });
}

const listsOf = (session, chatId) => session.pushes.filter((m) => m.t === 'chat.queue' && m.chatId === chatId);
const lineOf = ({ held, messages }) => (messages.length === 0 ? null : `${held ? 'held' : 'waiting'}: ${messages.map((m) => `${m.text} (${m.state})`).join(', ')}`);

/** Waits until the phone's list and the one in the host's window both read `line` (null: empty). */
async function bothShow(ctx, { device, session, chatId }, line) {
  await waitForWaiting(ctx, device, line);
  const phone = () => listsOf(session, chatId).at(-1);
  await ctx.waitFor(async () => phone() !== undefined && lineOf(phone()) === line, { timeoutMs: 10_000, intervalMs: 80, label: `the phone's list "${line}"` }).catch((err) => {
    throw new Error(`${err.message}; its last one: ${JSON.stringify(phone())}`);
  });
}

const idOf = (session, chatId, text) => listsOf(session, chatId).at(-1).messages.find((m) => m.text === text)?.id;

async function phoneSends(ctx, session, chatId, text) {
  const answer = await session.request('chat.send', { chatId, text, queue: true });
  ctx.checkEqual([answer.ok, answer.result], [true, { outcome: 'waiting' }], `the host tells the phone "${text}" waits`);
}

async function watch(ctx, session, chatId, args) {
  const { total } = (await session.request('chat.read', { chatId })).result;
  ctx.checkEqual((await session.request('chat.watch', { chatId, from: total, ...args })).ok, true, 'the phone watches the chat');
}

export async function waitingOnThePhone(ctx) {
  const host = await hostAndPhone(ctx, 'pa70', ['stop-then-replies', 'stop-with-waiting']);
  const { device, session, chatId, standIns } = host;
  await watch(ctx, session, chatId, { queue: true });
  await ctx.waitFor(async () => listsOf(session, chatId).length > 0, { label: 'the first list on the phone' });
  ctx.checkEqual(listsOf(session, chatId).map(lineOf), [null], 'the phone is told the empty list at once, so it knows its host can hold messages');

  await phoneSends(ctx, session, chatId, FIRST);
  await bothShow(ctx, host, `waiting: ${FIRST} (waiting)`);
  const [row] = listsOf(session, chatId).at(-1).messages;
  ctx.checkEqual([row.editable, row.needsEdit, listsOf(session, chatId).at(-1).midReply], [true, false, true], 'the phone may edit it, and is told the agent reads it after its step');
  await phoneSends(ctx, session, chatId, SECOND);
  await bothShow(ctx, host, `waiting: ${FIRST} (waiting), ${SECOND} (waiting)`);
  await ctx.shot(device, 'waiting-from-the-phone');
  await pressInRow(ctx, device, SECOND, 'Remove');
  await bothShow(ctx, host, `waiting: ${FIRST} (waiting)`);
  ctx.step('two messages from the phone showed in the window; one removed there left the phone\'s list');

  await addWaiting(ctx, device, SECOND);
  await bothShow(ctx, host, `waiting: ${FIRST} (waiting), ${SECOND} (waiting)`);
  const gone = idOf(session, chatId, SECOND);
  ctx.checkEqual((await session.request('chat.queue_remove', { chatId, id: gone })).ok, true, 'the phone removes one the window added');
  await bothShow(ctx, host, `waiting: ${FIRST} (waiting)`);
  const again = await session.request('chat.queue_remove', { chatId, id: gone });
  ctx.checkEqual(again.ok ? 'removed' : [again.error.code, again.error.message], ['failed', 'That message is not waiting any more.'], 'removing it twice says it is gone');

  await allowOnce(ctx, device);
  await bothShow(ctx, host, `waiting: ${FIRST} (sending)`);
  await phoneSends(ctx, session, chatId, SECOND);
  await phoneSends(ctx, session, chatId, THIRD);
  await bothShow(ctx, host, `waiting: ${FIRST} (sending), ${SECOND} (waiting), ${THIRD} (waiting)`);
  const now = await session.request('chat.queue_send_now', { chatId, id: idOf(session, chatId, THIRD) });
  ctx.checkEqual([now.ok, now.result], [true, { outcome: 'waiting' }], 'the phone sends the last one now; the reply has to stop first');
  await waitForReplies(ctx, device, 3);
  ctx.checkEqual(claudeReceived(standIns), [PROMPT, THIRD, TOGETHER(FIRST, SECOND)], 'the agent got that one by itself, then the others together');
  await bothShow(ctx, host, null);
  ctx.checkEqual((await story(device)).slice(2), ['note: Stopped', `you: ${THIRD}`, `agent: ${REPLY}`, `you: ${TOGETHER(FIRST, SECOND)}`, `agent: ${REPLY}`], 'the window shows the stopped reply, then each message with its reply');
  const pushes = session.pushes.filter((m) => m.chatId === chatId);
  const shown = pushes.findIndex((m) => m.t === 'chat.event' && m.event.type === 'user_message' && m.event.text === THIRD);
  const left = pushes.findIndex((m, i) => i > 0 && m.t === 'chat.queue' && m.messages.every((w) => w.text !== THIRD) && pushes.slice(0, i).some((p) => p.t === 'chat.queue' && p.messages.some((w) => w.text === THIRD)));
  ctx.check(shown !== -1 && left > shown, `the phone sees the message in the chat (${shown}) before it leaves the list (${left})`);
  ctx.step('Send now on the phone stopped the reply and sent one message alone; the others followed');

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  const second = { ...host, chatId: await chatOnAQuestion(ctx, device) };
  await watch(ctx, session, second.chatId, { queue: true });
  await phoneSends(ctx, session, second.chatId, FIRST);
  await allowOnce(ctx, device);
  await bothShow(ctx, second, `waiting: ${FIRST} (sending)`);
  ctx.checkEqual((await session.request('chat.stop', { chatId: second.chatId })).ok, true, 'the phone stops the reply');
  await waitForReplies(ctx, device, 1);
  await bothShow(ctx, second, `held: ${FIRST} (waiting)`);
  await staysQuiet(ctx, () => standIns.claude.state().log.filter((l) => l.kind === 'prompt').length, 'nothing goes out after the phone\'s Stop');
  ctx.checkEqual(await outcomes(ctx, device), ['done'], 'no reply started for it');
  await ctx.shot(device, 'held-by-the-phone');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chats matched the recordings');
  ctx.step('Stop on the phone held the message on both');
}

export async function olderPhoneHearsNoList(ctx) {
  const { device, session, chatId, standIns } = await hostAndPhone(ctx, 'pa71', ['stop-then-replies']);
  await watch(ctx, session, chatId, {});
  await addWaiting(ctx, device, FIRST);
  const refused = await session.request('chat.send', { chatId, text: SECOND });
  ctx.checkEqual(refused.ok ? 'taken' : refused.error.message, RUNNING, 'its message is refused while a reply runs, as before');
  await waitForWaiting(ctx, device, `waiting: ${FIRST} (waiting)`);
  await allowOnce(ctx, device);
  await waitForWaiting(ctx, device, `waiting: ${FIRST} (sending)`);
  await press(ctx, device, STOP);
  await waitForReplies(ctx, device, 1);
  await waitForWaiting(ctx, device, `held: ${FIRST} (waiting)`);

  const sent = await session.request('chat.send', { chatId, text: THIRD });
  ctx.checkEqual([sent.ok, sent.result], [true, {}], 'with the reply over its message is taken, answered as before');
  await waitForReplies(ctx, device, 2);
  await staysQuiet(ctx, () => claudeReceived(standIns), 'the held message does not follow');
  ctx.checkEqual(claudeReceived(standIns), [PROMPT, THIRD], 'its message went alone');
  await waitForWaiting(ctx, device, `held: ${FIRST} (waiting)`);
  ctx.check(session.pushes.some((m) => m.t === 'chat.event' && m.event.type === 'user_message' && m.event.text === THIRD), 'the phone saw its message in the chat');
  ctx.checkEqual(session.pushes.filter((m) => m.t === 'chat.queue'), [], 'the phone was never told of a list');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('a phone from before the list was answered as before, and left the held message held');
}
