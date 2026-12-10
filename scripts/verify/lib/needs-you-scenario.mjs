// A Claude chat on the provider stand-in whose questions are answered from the "Needs you" view of the
// chat list. The view counts what waits, Once there resolves the card in the chat, the first answer
// wins between the card and the view, and an always-ask question offers only "Open to answer".
// Replays the chat-modes recording: seven allowed calls, then a denied always-ask delete.

import { pendingQuestions } from './approval-flows.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { selectOption } from './ui-forms.mjs';

const PASSWORD = 'verify-needs-you-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const MODE = `${CHAT} select[aria-label="Approval mode"]`;
const LIST = '[data-cv-chat-list]';
const ITEM = '[data-cv-needs-you-item]';
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const HOME_TAB = '[data-tabbar] [data-cv-tab="__home__"]';

function screen(device) {
  return device.page.evaluate(({ chat, card, list, item }) => {
    const root = document.querySelector(chat);
    const items = [...document.querySelectorAll(`${list} ${item}`)];
    return {
      replies: root ? root.querySelectorAll('[data-cv-chat-agent]').length : 0,
      status: root?.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      card: root?.querySelector(card)?.getAttribute('data-cv-chat-question') ?? null,
      cardShown: !!root?.querySelector(card) && root.getClientRects().length > 0,
      count: Number(document.querySelector(`${list} [data-cv-needs-you-count]`)?.getAttribute('data-cv-needs-you-count') ?? -1),
      items: items.map((el) => ({ id: el.getAttribute('data-cv-needs-you-item'), text: el.innerText, buttons: [...el.querySelectorAll('button')].map((b) => b.textContent.trim()) })),
      chatRow: document.querySelector(`${list} [data-cv-chat-group="working"] [data-cv-chat-activity="needs_you"]`) !== null,
    };
  }, { chat: CHAT, card: CARD, list: LIST, item: ITEM });
}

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

async function sendAndWaitForQuestion(ctx, device, text) {
  await send(ctx, device, text);
  const shown = await ctx.ui.waitFor(async () => {
    const s = await screen(device);
    return s.card && s.items.length === 1 ? s : null;
  }, { label: `the question for "${text}" in the chat and in Needs you` });
  const [question] = await pendingQuestions(device);
  return { shown, question };
}

export async function answerFromNeedsYou(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
  const device = await ctx.launchDevice('ap7', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ap7'), PASSWORD);
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await ctx.ui.waitFor(async () => (await device.page.$(MODE)) !== null, { label: 'the mode of the new chat' });
  await selectOption(device, MODE, 'ask');
  await ctx.ui.clickSelector(device, `${LIST} [role=tab][data-value="needs_you"]`);
  ctx.checkEqual((await screen(device)).count, 0, 'Needs you counts nothing before any question');

  // Once from the view resolves the card in the chat.
  const first = await sendAndWaitForQuestion(ctx, device, 'Look at web-01.');
  ctx.checkEqual([first.shown.count, first.shown.items[0].id, first.shown.card], [1, first.question.request_id, first.question.request_id], 'the waiting question is counted and listed in Needs you, the same one the chat card shows');
  ctx.checkEqual(first.shown.items[0].buttons, ['Open', 'Allow once', 'Deny'], 'a normal question offers Open, Once and Deny in Needs you');
  ctx.check(first.shown.items[0].text.includes(first.question.vault.name), `the item names the vault: ${first.shown.items[0].text}`);
  // The new chat joins the list once it is saved, a moment after its first message.
  await ctx.ui.waitFor(async () => (await screen(device)).chatRow, { label: 'the chat that needs the user is in Working now, marked Needs you' });
  await ctx.shot(device, 'needs-you-normal');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${ITEM} button` });
  await waitForReply(ctx, device, 1);
  const after = await screen(device);
  ctx.checkEqual([after.count, after.items, after.card, after.chatRow], [0, [], null, false], 'Once from Needs you answered the chat: the card, the item and the mark are gone');
  ctx.step('Once from "Needs you" resolved the card in the chat and the agent went on');

  // The card answers first; the view lets the question go and a later answer is refused.
  const second = await sendAndWaitForQuestion(ctx, device, 'Note that web-01 is patched.');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${CARD} button` });
  await waitForReply(ctx, device, 2);
  ctx.checkEqual((await screen(device)).items, [], 'the card answered first: the question left Needs you');
  const late = await ctx.ui.invokeResult(device, 'approval_respond', { request_id: second.question.request_id, choice: 'deny' });
  ctx.check(!late.ok, `a later answer from elsewhere is refused: ${JSON.stringify(late).slice(0, 160)}`);
  ctx.step('the card answered first; Needs you dropped the question and a later answer was refused');

  // Full auto: changes run; the always-ask delete offers only "Open to answer", which brings the chat forward.
  await selectOption(device, MODE, 'full_auto');
  const quiet = ['Look at web-01 again.', 'Look at db-01.', 'Note on db-01 that it is tuned.', 'Note on db-01 that it is tuned again.', 'Note on app-01 that it runs by itself.'];
  for (const [i, text] of quiet.entries()) {
    await send(ctx, device, text);
    await waitForReply(ctx, device, 3 + i);
  }
  const always = await sendAndWaitForQuestion(ctx, device, 'Delete the old credential.');
  ctx.checkEqual([always.question.kind, always.shown.items[0].buttons], ['always_ask', ['Open to answer']], 'an always-ask question offers only "Open to answer" in Needs you');
  ctx.check(always.shown.items[0].text.includes('Always asks'), `the item says it always asks: ${always.shown.items[0].text}`);
  await ctx.ui.clickSelector(device, HOME_TAB);
  await ctx.ui.waitFor(async () => !(await screen(device)).cardShown, { label: 'the chat out of sight' });
  await ctx.shot(device, 'needs-you-always-ask');
  await ctx.ui.clickText(device, 'Open to answer', { exact: true, selector: `${ITEM} button` });
  await ctx.ui.waitFor(async () => (await screen(device)).cardShown, { label: '"Open to answer" brought the chat and its card forward' });
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await waitForReply(ctx, device, 8);
  ctx.checkEqual((await screen(device)).count, 0, 'nothing is left in Needs you');
  ctx.step('the always-ask question opened its chat from Needs you and was denied there');

  const answers = standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
  ctx.checkEqual(answers, ['allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'allow', 'deny'], 'Claude got each answer, from the view or the card');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
}
