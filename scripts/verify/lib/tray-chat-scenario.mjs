// A Claude chat on the provider stand-in, in a trusted vault, that keeps running with the window
// closed to the tray. The tray counts what waits and lists the chat; desktop notifications answer a
// normal question with Once and open the chat for an always-ask one. Replays the chat-modes recording.

import { pendingQuestions } from './approval-flows.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { selectChatMode } from './ui-forms.mjs';
import { clickTrayItem, closeToTray, launchTrustDevice, notifications, pressNotification, processAlive, trayState } from './trust-flows.mjs';

const PASSWORD = 'verify-tray-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const MODE = `${CHAT} button[data-cv-chat-mode-button]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const FIRST = 'Look at web-01.';
/** The chat's name: its first message without the closing full stop. */
const FIRST_TITLE = 'Look at web-01';

function screen(device) {
  return device.page.evaluate(({ chat, card }) => {
    const root = document.querySelector(chat);
    return {
      replies: root ? root.querySelectorAll('[data-cv-chat-agent]').length : 0,
      status: root?.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      card: root?.querySelector(card)?.getAttribute('data-cv-chat-question') ?? null,
      cardShown: !!root?.querySelector(card) && root.getClientRects().length > 0,
    };
  }, { chat: CHAT, card: CARD });
}

/** Types and sends in the chat; the window may be hidden, the page still runs. */
async function send(ctx, device, text) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
}

async function waitForReply(ctx, device, replies) {
  await ctx.ui.waitFor(async () => {
    const s = await screen(device);
    if (s.card) throw new Error(`a question was asked: ${s.card}`);
    return s.replies === replies && s.status === 'ready';
  }, { label: `reply ${replies}` });
}

async function waitForQuestion(ctx, device, label) {
  return ctx.ui.waitFor(async () => {
    const [question] = await pendingQuestions(device);
    const notes = await notifications(device);
    return question && notes.length > 0 && !notes[notes.length - 1].closed ? { question, notice: notes[notes.length - 1], index: notes.length - 1 } : null;
  }, { label: `${label}: the question and its notification` });
}

const nothingWaits = async (device) => (await pendingQuestions(device)).length === 0;

/** A device with one trusted vault and a new chat in Ask mode. */
async function trustedChat(ctx, name) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const device = await launchTrustDevice(ctx, name, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  const file = vaultAt(ctx, name);
  await ctx.flows.createVault(device, file, PASSWORD);
  const [{ id: vaultId }] = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults;
  await ctx.ui.invoke(device, 'vault_trust_grant', { vaultId, password: PASSWORD });
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await ctx.ui.waitFor(async () => (await device.page.$(MODE)) !== null, { label: 'the mode of the new chat' });
  await selectChatMode(device, 'ask');
  return { device, standIns, file };
}

/**
 * Trust suite: the chat keeps running with the window closed. The tray counts the waiting question
 * and lists the chat under Needs you; Once from the notification lets the agent finish its reply with
 * the window still closed. A second question opens the chat from its row in the tray menu.
 */
export async function chatsRunWithWindowClosed(ctx) {
  const { device, standIns, file } = await trustedChat(ctx, 'tr9');
  const quiet = await trayState(device);
  ctx.checkEqual([quiet.title, quiet.menu.includes('Needs you'), quiet.menu.includes('1 vault open')], ['', false, true], 'the tray counts nothing and says one vault is open');

  await closeToTray(device);
  ctx.check(processAlive(device), 'the app keeps running with the window closed');
  ctx.checkEqual(await ctx.ui.invoke(device, 'vault_is_unlocked', { filePath: file }), true, 'the trusted vault stays open');
  await send(ctx, device, FIRST);
  const asked = await waitForQuestion(ctx, device, 'first message');
  const tray = await trayState(device);
  ctx.checkEqual(tray.visible, false, 'the window is still closed');
  ctx.checkEqual(tray.title, '1', 'the tray icon counts the waiting question');
  const row = tray.items.find((i) => i.label === FIRST_TITLE);
  ctx.check(tray.menu.includes('Needs you') && !!row, `the tray menu lists the chat under Needs you: ${JSON.stringify(tray.items)}`);
  ctx.check(row?.sublabel?.length > 0, `the row says what the agent wants: ${row?.sublabel}`);
  ctx.check(tray.items.some((i) => i.label === '1 vault open' && i.enabled === false), 'the menu says one vault is open');
  ctx.checkEqual(tray.items.find((i) => i.label === 'Quit Conduit')?.sublabel, 'Stops 1 running chat.', 'Quit says it stops the running chat');
  ctx.checkEqual([asked.notice.title, asked.notice.actions], [`${FIRST_TITLE} needs your OK`, ['Allow once', 'Deny', 'Open chat']], 'the notification offers Allow once, Deny and Open chat');
  ctx.check(asked.notice.body.endsWith(`, in ${asked.question.vault.name}.`), `the notification names the vault: ${asked.notice.body}`);
  ctx.step('window closed: the chat asks, the tray counts 1 and lists it, a notification offers Once, Deny and Open chat');


  await pressNotification(device, asked.index, 'Allow once');
  await waitForReply(ctx, device, 1);
  const after = await trayState(device);
  ctx.checkEqual([after.visible, after.title, after.menu.includes('Needs you'), await nothingWaits(device)], [false, '', false, true], 'answered from the notification: the reply finished with the window closed, nothing waits');
  ctx.checkEqual((await notifications(device))[asked.index].closed, true, 'the answered notification went away');
  ctx.step('Once from the notification: the agent finished its reply with the window still closed');

  await send(ctx, device, 'Note that web-01 is patched.');
  await waitForQuestion(ctx, device, 'second message');
  await ctx.ui.waitFor(async () => (await trayState(device)).items.some((i) => i.label === FIRST_TITLE), { label: 'the chat in the tray menu again' });
  await clickTrayItem(device, FIRST_TITLE);
  await ctx.ui.waitFor(async () => (await trayState(device)).visible === true && (await screen(device)).cardShown, { label: 'the tray row opened the window on the chat and its question' });
  await ctx.shot(device, 'opened-from-tray-row');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${CARD} button` });
  await waitForReply(ctx, device, 2);
  ctx.checkEqual((await trayState(device)).title, '', 'the count is gone once answered in the chat');
  ctx.checkEqual(standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior), ['allow', 'allow'], 'Claude got both answers');
  ctx.step('the tray row opened the window on the chat, and its question was answered there');
}

/**
 * Approvals suite: with no window open, a normal question is answered with Once from its
 * notification, and an always-ask question's notification offers only "Open to answer", which opens
 * the chat on its question. Nothing is denied for lack of a window.
 */
export async function answerFromNotification(ctx) {
  const { device, standIns } = await trustedChat(ctx, 'ap8');
  await closeToTray(device);
  await send(ctx, device, FIRST);
  const normal = await waitForQuestion(ctx, device, 'normal question');
  ctx.checkEqual(normal.notice.actions, ['Allow once', 'Deny', 'Open chat'], 'a normal question offers Allow once, Deny and Open chat');
  await pressNotification(device, normal.index, 'Allow once');
  await waitForReply(ctx, device, 1);
  ctx.checkEqual(await nothingWaits(device), true, 'the question was answered from the notification');

  await send(ctx, device, 'Note that web-01 is patched.');
  const second = await waitForQuestion(ctx, device, 'second normal question');
  await pressNotification(device, second.index, 'Allow once');
  await waitForReply(ctx, device, 2);
  ctx.step('window closed: Once from the notifications answered both questions');

  await selectChatMode(device, 'full_auto');
  const quiet = ['Look at web-01 again.', 'Look at db-01.', 'Note on db-01 that it is tuned.', 'Note on db-01 that it is tuned again.', 'Note on app-01 that it runs by itself.'];
  for (const [i, text] of quiet.entries()) {
    await send(ctx, device, text);
    await waitForReply(ctx, device, 3 + i);
  }
  const always = await waitForAlwaysAsk(ctx, device);
  ctx.checkEqual([always.question.kind, always.notice.actions], ['always_ask', ['Open to answer']], 'an always-ask question offers only "Open to answer"');
  ctx.check(always.notice.body.includes('This always asks'), `the notification says it always asks: ${always.notice.body}`);
  ctx.checkEqual((await trayState(device)).visible, false, 'the window is still closed while it waits');
  await pressNotification(device, always.index, 'Open to answer');
  await ctx.ui.waitFor(async () => (await trayState(device)).visible === true && (await screen(device)).cardShown, { label: '"Open to answer" opened the window on the chat and its question' });
  ctx.checkEqual((await pendingQuestions(device)).length, 1, 'opening the chat answered nothing');
  await ctx.shot(device, 'open-to-answer');
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await waitForReply(ctx, device, 8);
  ctx.checkEqual(await nothingWaits(device), true, 'nothing is left waiting');
  ctx.checkEqual((await notifications(device)).map((n) => n.closed), [true, true, true], 'every notification went away once answered');
  const answers = standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
  ctx.checkEqual(answers, ['allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'deny'], 'Claude got each answer: Once from the notifications, the mode, and Deny in the chat');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('the always-ask notification opened the chat, where it was denied');
}

async function waitForAlwaysAsk(ctx, device) {
  await send(ctx, device, 'Delete the old credential.');
  return waitForQuestion(ctx, device, 'always-ask question');
}
