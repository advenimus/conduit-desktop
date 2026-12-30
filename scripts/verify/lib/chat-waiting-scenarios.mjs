// Messages sent while a reply runs, on the provider stand-ins and in the real window: they wait over the
// message box, the agent reads them after its step, Stop holds them, Send now sends one by itself, and
// they are there, held, after a quit, a crash and a vault lock. A question the agent asks keeps each
// reply running for as long as the scenario needs; where a recording holds a handed over message until
// the host stops the reply, the message stays "Being sent" as long.

import path from 'node:path';
import { vaultAt } from './scenario-helpers.mjs';
import { restartDevice } from './trust-flows.mjs';
import {
  CHAT_TAB, STOP, addWaiting, allowOnce, askUntilQuestion, boxText, chatStatus, claudeReceived, codexReceived, openChat, outcomes, press, pressInRow,
  record, recorded, staysQuiet, story, type, waitForReplies, waitForWaiting, waiting, waitingFiles, waitingLine,
} from './chat-waiting.mjs';

export const PROMPT = 'Call echo once with the text hello. After it returns, reply with only the word DONE.';
export const FIRST = 'Also add the word BANANA to your reply.';
export const SECOND = 'Keep it in capital letters.';
export const THIRD = 'Reply ok.';
export const TOGETHER = (...texts) => texts.join('\n\n');
/** electron/services/chats/chat-queue.ts WAITING_MAX */
const MOST_WAITING = 20;
const SEND_NOW_KEY = process.platform === 'darwin' ? 'Meta+Enter' : 'Control+Enter';

const PROVIDERS = {
  Claude: {
    standIns: (ctx, tape) => ctx.providerStandIns({ claude: [tape] }),
    standIn: (s) => s.claude,
    received: claudeReceived,
    read: { tape: 'waiting-read-mid-reply', reply: 'DONE BANANA' },
    stop: { tape: 'stop-then-replies', reply: 'ok', dropped: [] },
  },
  Codex: {
    standIns: (ctx, tape) => ctx.providerStandIns({ codex: [tape] }),
    standIn: (s) => s.codex,
    received: codexReceived,
    read: { tape: 'steer-part1', reply: 'All done.' },
    // The stand-in's log has the message Codex was given and then dropped with the reply.
    stop: { tape: 'steer-stop-then-replies', reply: 'second answer', dropped: [`mid-reply: ${FIRST}`] },
  },
};

const processes = (standIn) => standIn.state().log.filter((l) => l.kind === 'launch').length;

export function checkRecording(ctx, standIn, starts) {
  ctx.checkEqual(processes(standIn), starts, `the chat used ${starts} provider process(es)`);
  ctx.checkEqual(standIn.state().diverged, null, 'the chat matched the recording');
}

/** Two messages sent mid-reply are read together after the agent's step, in the same reply. */
export async function waitingReadMidReply(ctx, { device: name, provider, password }) {
  const { standIns, standIn, received, read } = PROVIDERS[provider];
  const made = standIns(ctx, read.tape);
  const device = await openChat(ctx, name, provider, made, password);
  await askUntilQuestion(ctx, device, PROMPT);
  await addWaiting(ctx, device, FIRST);
  await addWaiting(ctx, device, SECOND);
  const list = await waiting(device);
  ctx.checkEqual(await waitingLine(device), `waiting: ${FIRST} (waiting), ${SECOND} (waiting)`, 'both messages wait, in the order they were sent');
  ctx.check(list.words.includes('2 messages waiting') && list.words.includes(`${provider} reads them after this step`), `the list says when the agent reads them: ${JSON.stringify(list.words)}`);
  ctx.checkEqual(list.rows.map((r) => r.on), [['Send now', 'Edit', 'Remove'], ['Send now', 'Edit', 'Remove']], 'each can be sent now, edited and removed');
  ctx.check(await ctx.ui.exists(device, STOP), 'the reply still runs, with Stop beside the box');
  ctx.checkEqual(await story(device), [`you: ${PROMPT}`, 'tool: asking'], 'nothing that waits shows in the chat yet');
  await ctx.shot(device, `waiting-${name}`);

  await allowOnce(ctx, device);
  await waitForReplies(ctx, device, 1);
  ctx.checkEqual(await story(device), [`you: ${PROMPT}`, 'tool: done', `you: ${TOGETHER(FIRST, SECOND)}`, `agent: ${read.reply}`], 'the chat shows both after the step that ended and ahead of the answer');
  ctx.checkEqual(await waitingLine(device), null, 'nothing waits any more');
  await staysQuiet(ctx, () => received(made), 'nothing goes out a second time');
  ctx.checkEqual(received(made), [PROMPT, `mid-reply: ${TOGETHER(FIRST, SECOND)}`], 'the agent got both, together, in the reply that ran');
  ctx.checkEqual(await outcomes(ctx, device), ['done'], 'it was one reply, which ended once');
  await ctx.shot(device, `waiting-read-${name}`);
  checkRecording(ctx, standIn(made), 1);
  ctx.step(`${provider} read two waiting messages after its step, in the same reply`);
}

/** Stop, with a message on its way to the agent, holds the list and starts nothing; a new message takes the held ones along. */
export async function stopHoldsWaiting(ctx, { device: name, provider, password }) {
  const { standIns, standIn, received, stop } = PROVIDERS[provider];
  const made = standIns(ctx, stop.tape);
  const device = await openChat(ctx, name, provider, made, password);
  await askUntilQuestion(ctx, device, PROMPT);
  await addWaiting(ctx, device, FIRST);
  await allowOnce(ctx, device);
  await waitForWaiting(ctx, device, `waiting: ${FIRST} (sending)`);
  const [sending] = (await waiting(device)).rows;
  ctx.checkEqual(sending.on, [], 'a message on its way cannot be edited, removed or sent now');
  ctx.check(sending.words.includes('Being sent'), `it says so: ${JSON.stringify(sending.words)}`);
  await addWaiting(ctx, device, SECOND);

  await press(ctx, device, STOP);
  await waitForReplies(ctx, device, 1);
  await waitForWaiting(ctx, device, `held: ${FIRST} (waiting), ${SECOND} (waiting)`);
  const held = (await waiting(device)).words;
  ctx.check(held.includes('2 messages on hold') && held.includes('Not sent. Send a new message and these go with it'), `the list says what is held and how it goes: ${JSON.stringify(held)}`);
  const got = [PROMPT, ...stop.dropped];
  await staysQuiet(ctx, () => received(made), 'nothing goes out after Stop');
  ctx.checkEqual(received(made), got, 'the agent has none of what waited');
  ctx.checkEqual(await story(device), [`you: ${PROMPT}`, 'tool: done', 'note: Stopped'], 'the chat says the reply stopped, and shows none of what waited');
  await ctx.shot(device, `waiting-held-${name}`);

  await type(ctx, device, THIRD);
  await device.page.keyboard.press('Enter');
  await waitForReplies(ctx, device, 2);
  ctx.checkEqual(received(made), [...got, TOGETHER(FIRST, SECOND, THIRD)], 'the new message took the held ones along, in order');
  ctx.checkEqual((await story(device)).slice(3), [`you: ${TOGETHER(FIRST, SECOND, THIRD)}`, `agent: ${stop.reply}`], 'the chat shows them as one message with its reply');
  ctx.checkEqual(await waitingLine(device), null, 'nothing is held any more');
  checkRecording(ctx, standIn(made), 1);
  ctx.step(`Stop held two waiting messages in a ${provider} chat; the next message took them along`);
}

/** The list as last told when the chat showed the message `text`, less the message itself. */
async function listAt(ctx, device, text) {
  const log = await recorded(ctx, device);
  const at = log.findIndex((r) => r.event?.type === 'user_message' && r.event.text === text);
  const list = log.slice(0, at).filter((r) => r.list).at(-1)?.list;
  return list && { held: list.held, messages: list.messages.filter((m) => m.text !== text).map((m) => `${m.text} (${m.state})`) };
}

/** Send now on the last of the waiting messages stops the reply and sends it alone; the others stay, and go once its reply ended. */
export async function sendNowOne(ctx, { device: name, provider, password }) {
  const { standIns, standIn, received, stop } = PROVIDERS[provider];
  const made = standIns(ctx, stop.tape);
  const device = await openChat(ctx, name, provider, made, password);
  await askUntilQuestion(ctx, device, PROMPT);
  await addWaiting(ctx, device, FIRST);
  await allowOnce(ctx, device);
  await waitForWaiting(ctx, device, `waiting: ${FIRST} (sending)`);
  await addWaiting(ctx, device, SECOND);
  await addWaiting(ctx, device, THIRD);

  await pressInRow(ctx, device, THIRD, 'Send now');
  await waitForReplies(ctx, device, 3);
  ctx.checkEqual(received(made), [PROMPT, ...stop.dropped, THIRD, TOGETHER(FIRST, SECOND)], 'the agent got the one sent now by itself, then the others together');
  ctx.checkEqual(await listAt(ctx, device, THIRD), { held: false, messages: [`${FIRST} (waiting)`, `${SECOND} (waiting)`] }, 'the others stayed waiting while it went');
  ctx.checkEqual(
    await story(device),
    [`you: ${PROMPT}`, 'tool: done', 'note: Stopped', `you: ${THIRD}`, `agent: ${stop.reply}`, `you: ${TOGETHER(FIRST, SECOND)}`, `agent: ${stop.reply}`],
    'the chat shows the reply stopped, then each message with its reply',
  );
  ctx.checkEqual(await outcomes(ctx, device), ['done', 'done', 'done'], 'three replies ended, none in an error');
  ctx.checkEqual(await waitingLine(device), null, 'nothing waits any more');
  await ctx.shot(device, `waiting-send-now-${name}`);
  checkRecording(ctx, standIn(made), 1);
  ctx.step(`Send now in a ${provider} chat stopped the reply and sent one message alone; the others followed`);
}

/** Edit, Up, Remove, the limit of the list, and the send now keys on what was just typed. */
export async function changeWaiting(ctx, { device: name, password }) {
  const { standIns, standIn, received, stop } = PROVIDERS.Claude;
  const made = standIns(ctx, stop.tape);
  const device = await openChat(ctx, name, 'Claude', made, password);
  const key = (k) => device.page.keyboard.press(k);
  await askUntilQuestion(ctx, device, PROMPT);
  for (const text of [FIRST, SECOND, THIRD]) await addWaiting(ctx, device, text);

  await type(ctx, device, 'typed since');
  await pressInRow(ctx, device, SECOND, 'Edit');
  await waitForWaiting(ctx, device, `waiting: ${FIRST} (waiting), ${THIRD} (waiting)`);
  await ctx.ui.waitFor(async () => (await boxText(device)) === `${TOGETHER(SECOND, 'typed since')}`, { label: 'the edited message ahead of what was typed' });
  await key('ControlOrMeta+A');
  await key('Backspace');
  await key('ArrowUp');
  await waitForWaiting(ctx, device, `waiting: ${FIRST} (waiting)`);
  await ctx.ui.waitFor(async () => (await boxText(device)) === THIRD, { label: 'Up in the empty box bringing the newest message back' });
  await key('ControlOrMeta+A');
  await key('Backspace');
  await pressInRow(ctx, device, FIRST, 'Remove');
  await waitForWaiting(ctx, device, null);
  ctx.step('Edit, Up and Remove each took their message off the list');

  for (let i = 1; i <= MOST_WAITING; i++) await addWaiting(ctx, device, `Message ${i}.`);
  await type(ctx, device, 'One too many.');
  await key('Enter');
  await ctx.ui.waitForText(device, `${MOST_WAITING} messages are already waiting in this chat.`);
  await ctx.ui.waitFor(async () => (await boxText(device)) === 'One too many.', { label: 'the refused message back in the box' });
  ctx.checkEqual((await waiting(device)).rows.length, MOST_WAITING, 'the refused message is not on the list');
  await ctx.shot(device, 'waiting-list-full');
  await key('ControlOrMeta+A');
  await key('Backspace');
  for (let i = MOST_WAITING; i > 1; i--) await pressInRow(ctx, device, `Message ${i}.`, 'Remove');
  await waitForWaiting(ctx, device, 'waiting: Message 1. (waiting)');
  ctx.step(`message ${MOST_WAITING + 1} was refused with its text kept`);

  await allowOnce(ctx, device);
  await waitForWaiting(ctx, device, 'waiting: Message 1. (sending)');
  await type(ctx, device, THIRD);
  await key(SEND_NOW_KEY);
  await waitForReplies(ctx, device, 3);
  ctx.checkEqual(received(made), [PROMPT, THIRD, 'Message 1.'], `${SEND_NOW_KEY} stopped the reply and sent what was typed by itself, ahead of what waited`);
  ctx.checkEqual(await boxText(device), '', 'and took it out of the box');
  checkRecording(ctx, standIn(made), 1);
}

/** A password unlock on a computer with Touch ID offers Quick Unlock a moment later, over everything the mouse could press. The app says while the offer is still to be answered. */
async function putOffQuickUnlock(ctx, device, vaultPath) {
  const [available, owed] = await Promise.all([ctx.ui.invoke(device, 'biometric_available'), ctx.ui.invoke(device, 'biometric_should_prompt', { vaultPath })]);
  if (available && owed) await press(ctx, device, '[role=dialog] button', { text: 'Not now' });
}

async function reopen(ctx, device, name, password) {
  await ctx.flows.waitForScreen(device, 'hub');
  await ctx.flows.openVault(device, vaultAt(ctx, name), password, { expect: 'unlocked' });
  await putOffQuickUnlock(ctx, device, vaultAt(ctx, name));
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await record(ctx, device);
}

const PAUSED = '[data-cv-chat-paused]';

/** After a normal quit what waited is there, held; Continue does not send it, and deleting the chat deletes its file. */
export async function waitingKeptAfterQuit(ctx, { device: name, password }) {
  const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
  const first = await openChat(ctx, name, 'Claude', standIns, password);
  await askUntilQuestion(ctx, first, PROMPT);
  await addWaiting(ctx, first, FIRST);
  await addWaiting(ctx, first, SECOND);
  ctx.checkEqual(waitingFiles(first).length, 1, 'the chat has a file of what waits');

  const device = await restartDevice(ctx, first, { env: standIns.env });
  await reopen(ctx, device, name, password);
  const held = `held: ${FIRST} (waiting), ${SECOND} (waiting)`;
  await waitForWaiting(ctx, device, held);
  ctx.checkEqual(await chatStatus(device), 'paused', 'the chat is paused');
  await staysQuiet(ctx, () => processes(standIns.claude), 'no provider process starts by itself');
  ctx.checkEqual(processes(standIns.claude), 1, 'the only process is the one from before the restart');
  await ctx.shot(device, 'waiting-after-quit');

  await press(ctx, device, `${PAUSED} button`, { text: 'Continue' });
  await allowOnce(ctx, device);
  await waitForReplies(ctx, device, 1);
  await staysQuiet(ctx, () => claudeReceived(standIns), 'a reply that ends sends nothing that is held');
  ctx.checkEqual(await waitingLine(device), held, 'Continue with no words left the messages held');
  ctx.check(!claudeReceived(standIns).some((t) => t.includes(FIRST) || t.includes(SECOND)), 'the agent got neither');

  await press(ctx, device, '[data-cv-chat-list] [data-cv-chat-entry]', { button: 'right' });
  await press(ctx, device, '[role=menu] [role=menuitem]', { text: 'Delete' });
  await press(ctx, device, '[role=dialog] button', { text: 'Delete' });
  await ctx.ui.waitFor(() => waitingFiles(device).length === 0, { label: 'the file of what waited going with its chat' });
  await waitForWaiting(ctx, device, null);
  checkRecording(ctx, standIns.claude, 2);
  ctx.step('two waiting messages came back held after a quit, stayed held through Continue, and went with the deleted chat');
}

/** Conduit is killed with one message handed over and one waiting, and started again: the first is on hold as maybe read, the second as it was. */
async function killedWithWaiting(ctx, name, password) {
  const standIns = ctx.providerStandIns({ claude: ['restart-with-waiting'] });
  const first = await openChat(ctx, name, 'Claude', standIns, password);
  await askUntilQuestion(ctx, first, PROMPT);
  await addWaiting(ctx, first, FIRST);
  await allowOnce(ctx, first);
  await waitForWaiting(ctx, first, `waiting: ${FIRST} (sending)`);
  await addWaiting(ctx, first, SECOND);
  await ctx.killDevice(first);

  const device = await ctx.launchDevice(name, { env: standIns.env });
  await reopen(ctx, device, name, password);
  await waitForWaiting(ctx, device, `held: ${FIRST} (unsure), ${SECOND} (waiting)`);
  return { device, standIns };
}

/** The agent got `text` as its one message since the restart, told of the restart ahead of it. */
function checkGotAfterRestart(ctx, standIns, text) {
  const [, ...since] = claudeReceived(standIns);
  ctx.check(since.length === 1 && since[0].startsWith('Context from Conduit: Conduit closed while you were working') && since[0].endsWith(`\n\n${text}`) && !since[0].slice(0, -text.length).includes(FIRST), `the agent got one message, told that Conduit restarted: ${JSON.stringify(since)}`);
}

/** After a kill nothing goes by itself; Send now on the message that may have been read sends it once, alone. */
export async function waitingKeptAfterKill(ctx, { device: name, password }) {
  const { device, standIns } = await killedWithWaiting(ctx, name, password);
  ctx.check((await waiting(device)).rows[0].words.includes('May already have been read'), 'the message handed over at the kill says it may have been read');
  await staysQuiet(ctx, () => processes(standIns.claude), 'no provider process starts by itself');
  ctx.checkEqual(processes(standIns.claude), 1, 'the only process is the one from before the kill');
  await ctx.shot(device, 'waiting-after-kill');

  await pressInRow(ctx, device, FIRST, 'Send now');
  await waitForReplies(ctx, device, 1);
  await staysQuiet(ctx, () => claudeReceived(standIns), 'the held message does not follow');
  checkGotAfterRestart(ctx, standIns, FIRST);
  ctx.checkEqual(await waitingLine(device), `held: ${SECOND} (waiting)`, 'the other one is still held');
  checkRecording(ctx, standIns.claude, 2);
  ctx.step('a message handed over as Conduit was killed came back marked as maybe read and went only on Send now');
}

/** A new message takes the held ones along, but not the one the agent may have read, which stays on the list. */
export async function maybeReadStaysBehind(ctx, { device: name, password }) {
  const { device, standIns } = await killedWithWaiting(ctx, name, password);
  const { words } = await waiting(device);
  ctx.check(words.includes('Send a new message and the unmarked one goes with it.'), `the list says which of the two goes with a new message: ${JSON.stringify(words)}`);
  await type(ctx, device, THIRD);
  await device.page.keyboard.press('Enter');
  await waitForReplies(ctx, device, 1);
  await staysQuiet(ctx, () => claudeReceived(standIns), 'the message that may have been read does not follow');
  checkGotAfterRestart(ctx, standIns, TOGETHER(SECOND, THIRD));
  await ctx.shot(device, 'waiting-maybe-read-stays');
  const left = await waiting(device);
  ctx.checkEqual(left?.rows.map((r) => [r.text, r.state, r.on]), [[FIRST, 'unsure', ['Send now', 'Edit', 'Remove']]], 'it is still on the list, marked, for the user to decide');
  ctx.checkEqual(left.state, 'held', 'and on hold, as nothing sends it by itself');
  checkRecording(ctx, standIns.claude, 2);
  ctx.step('a new message took the plain held message along and left the one that may have been read');
}

/** Locking a vault the chat uses pauses it and holds what waits; unlocking and Continue leave it held. */
export async function lockHoldsWaiting(ctx, { device: name, chatOnWork, lockWork, unlockWork }) {
  const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
  const device = await chatOnWork(ctx, name, standIns);
  await record(ctx, device);
  await askUntilQuestion(ctx, device, PROMPT);
  await addWaiting(ctx, device, FIRST);
  await addWaiting(ctx, device, SECOND);

  await lockWork(ctx, device);
  const held = `held: ${FIRST} (waiting), ${SECOND} (waiting)`;
  await waitForWaiting(ctx, device, held);
  ctx.checkEqual(await chatStatus(device), 'paused', 'the chat paused');
  await staysQuiet(ctx, () => processes(standIns.claude), 'nothing goes out from the paused chat');
  await ctx.shot(device, 'waiting-held-by-lock');

  await unlockWork(ctx, device);
  await putOffQuickUnlock(ctx, device, path.join(path.dirname(vaultAt(ctx, name)), 'Work.conduit'));
  ctx.checkEqual(await waitingLine(device), held, 'unlocking sends nothing');
  await press(ctx, device, `${PAUSED} button`, { text: 'Continue' });
  await allowOnce(ctx, device);
  await waitForReplies(ctx, device, 1);
  await staysQuiet(ctx, () => claudeReceived(standIns), 'the reply that ends sends nothing that is held');
  ctx.checkEqual(await waitingLine(device), held, 'Continue with no words left the messages held');
  checkRecording(ctx, standIns.claude, 2);
  ctx.step('a vault lock paused the chat and held its waiting messages');
}
