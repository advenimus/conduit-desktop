// A chat on the provider stand-in that goes through Ask, Ask for changes and Full auto, for Claude and
// for Codex. Each mode asks for exactly the right calls, "This asset in this chat" covers the next
// calls of that kind on that asset, an always-ask call offers only Once or Deny in Full auto, and the
// first answer wins. The recordings call real Conduit tools on made-up asset ids; results are replayed.

import { pendingQuestions } from './approval-flows.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { selectChatMode } from './ui-forms.mjs';

const PASSWORD = 'verify-chat-modes-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const MODE = `${CHAT} button[data-cv-chat-mode-button]`;
const JUMP_WAITING = `${CHAT} [data-cv-chat-jump-waiting]`;
const FULL_AUTO_NOTE = 'Actions run without asking. Always-ask actions still ask.';
const ASK_CHOICES = ['once', 'asset_in_chat', 'deny'];

function chatView(device) {
  return device.page.evaluate(({ chat, card, mode, bar }) => {
    const root = document.querySelector(chat);
    const shown = root?.querySelector(card);
    const pill = root?.querySelector(mode);
    return {
      replies: root ? root.querySelectorAll('[data-cv-chat-agent]').length : 0,
      status: root?.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      card: shown ? { text: shown.innerText, buttons: [...shown.querySelectorAll('button')].map((b) => b.textContent.trim()) } : null,
      mode: pill?.closest('[data-cv-chat-mode]')?.getAttribute('data-cv-chat-mode') ?? null,
      modeTone: root?.querySelector('[data-cv-chat-mode]')?.getAttribute('data-cv-chat-mode') ?? null,
      note: root?.innerText.includes('Actions run without asking.') ?? false,
      jumpDot: !!root?.querySelector(bar),
      onRow: shown ? shown.getAttribute('data-cv-chat-tool') === 'asking' : null,
      answers: [...(root?.querySelectorAll('[data-cv-chat-tool-answer]') ?? [])].map((a) => a.textContent.trim()),
      focusInCard: !!shown && shown.contains(document.activeElement),
    };
  }, { chat: CHAT, card: CARD, mode: MODE, bar: JUMP_WAITING });
}

async function send(ctx, device, text) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
}

/** Sends a message and waits for its reply with no question asked. */
async function sendAsksNothing(ctx, device, text, replies) {
  await send(ctx, device, text);
  await ctx.ui.waitFor(async () => {
    const view = await chatView(device);
    if (view.card) throw new Error(`a question was asked: ${view.card.text}`);
    return view.replies === replies && view.status === 'ready';
  }, { label: `reply ${replies} with no question` });
  ctx.checkEqual(await pendingQuestions(device), [], `"${text}" asked nothing`);
}

/** Sends a message and waits for its question card; returns the card and the question in the queue. */
async function sendAndWaitForCard(ctx, device, text) {
  await send(ctx, device, text);
  const view = await ctx.ui.waitFor(async () => {
    const v = await chatView(device);
    return v.card ? v : null;
  }, { label: `the question for "${text}"` });
  const [question] = await pendingQuestions(device);
  return { view, question };
}

async function answerCard(ctx, device, label, replies) {
  await ctx.ui.clickText(device, label, { exact: true, selector: `${CARD} button` });
  await ctx.ui.waitFor(async () => {
    const v = await chatView(device);
    return v.replies === replies && v.status === 'ready' && v.card === null;
  }, { label: `reply ${replies} after "${label}"` });
}

/** What differs between the providers: the recording, how the chat is picked, and what the provider was told. */
const PROVIDERS = {
  claude: {
    name: 'Claude',
    device: 'ap5',
    shotPrefix: '',
    recordings: { claude: ['chat-modes'] },
    answers: (standIns) => standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior),
    allowed: 'allow',
    denied: 'deny',
    diverged: (standIns) => standIns.claude.state().diverged,
  },
  codex: {
    name: 'Codex',
    device: 'ap6',
    shotPrefix: 'codex-',
    recordings: { codex: ['codex-chat-modes'] },
    answers: (standIns) => standIns.codex.state().log.filter((l) => l.kind === 'client' && l.method === null).map((l) => l.result?.action),
    allowed: 'accept',
    denied: 'decline',
    diverged: (standIns) => standIns.codex.state().diverged,
  },
};

export const chatModes = (ctx) => providerChatModes(ctx, PROVIDERS.claude);
export const codexChatModes = (ctx) => providerChatModes(ctx, PROVIDERS.codex);

async function providerChatModes(ctx, provider) {
  const standIns = ctx.providerStandIns(provider.recordings);
  const device = await ctx.launchDevice(provider.device, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, provider.device), PASSWORD);
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  if (provider.name !== 'Claude') await ctx.ui.clickText(device, provider.name, { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, `Chat with ${provider.name}`);

  const fresh = await ctx.ui.waitFor(async () => ((await chatView(device)).mode ? chatView(device) : null), { label: 'the mode of the new chat' });
  ctx.checkEqual([fresh.mode, fresh.note], ['ask_for_changes', false], 'before any chat picked a mode, a new chat starts in Ask for changes');
  await selectChatMode(device, 'full_auto');
  const full = await chatView(device);
  ctx.checkEqual([full.modeTone, full.note], ['full_auto', true], 'Full auto picked on a new chat shows in its own colour, with the note under it');
  await ctx.shot(device, `${provider.shotPrefix}chat-modes-new-chat-full-auto`);
  await selectChatMode(device, 'ask');

  // Ask: Look asks; "This asset" on a Look covers Looks only, so the Act on the same asset asks again.
  const look = await sendAndWaitForCard(ctx, device, 'Look at web-01.');
  ctx.checkEqual([look.question?.kind, look.question?.choices, look.question?.mode, look.question?.detail?.tool], ['normal', ASK_CHOICES, 'ask', 'entry_info'], 'in Ask a Look call asks, offering Once, This asset or Deny');
  ctx.checkEqual(look.view.card.buttons, ['Allow once', 'This asset', 'Deny'], 'the card shows Once, This asset and Deny');
  ctx.check(look.view.card.text.includes('This chat is in Ask, so every action needs your OK.'), `the card says which mode asked: ${JSON.stringify(look.view.card.text)}`);
  ctx.checkEqual(look.view.onRow, true, "the question opens on its tool call's row");
  ctx.checkEqual(look.view.jumpDot, false, 'no amber dot on jump to latest while the waiting question is in view');
  await ctx.shot(device, `${provider.shotPrefix}chat-modes-ask-card`);
  await answerCard(ctx, device, 'This asset', 1);

  const act = await sendAndWaitForCard(ctx, device, 'Note that web-01 is patched.');
  ctx.checkEqual([act.question?.detail?.tool, act.question?.choices], ['entry_update_notes', ASK_CHOICES], 'a change to the same asset still asks: This asset on a Look does not cover changes');
  await answerCard(ctx, device, 'Allow once', 2);
  ctx.checkEqual((await chatView(device)).answers.slice(-2), ['You allowed this asset for the chat here', 'You allowed it here'], 'each answered row folds back saying who answered');
  await sendAsksNothing(ctx, device, 'Look at web-01 again.', 3);
  ctx.step('Ask: a Look asked; This asset covered the next Look on web-01, not the change');

  // Ask for changes: Looks run; "This asset" on a change covers the next change to that asset.
  await selectChatMode(device, 'ask_for_changes');
  await sendAsksNothing(ctx, device, 'Look at db-01.', 4);
  const change = await sendAndWaitForCard(ctx, device, 'Note on db-01 that it is tuned.');
  ctx.checkEqual([change.question?.detail?.tool, change.question?.mode], ['entry_update_notes', 'ask_for_changes'], 'in Ask for changes a change asks');
  await answerCard(ctx, device, 'This asset', 5);
  await sendAsksNothing(ctx, device, 'Note on db-01 that it is tuned again.', 6);
  ctx.step('Ask for changes: a Look ran; This asset covered the next change to db-01');

  // Full auto: changes run; an always-ask call still asks, Once or Deny only; the first answer wins.
  await selectChatMode(device, 'full_auto');
  await sendAsksNothing(ctx, device, 'Note on app-01 that it runs by itself.', 7);
  const always = await sendAndWaitForCard(ctx, device, 'Delete the old credential.');
  ctx.checkEqual([always.question?.kind, always.question?.choices], ['always_ask', ['once', 'deny']], 'in Full auto an always-ask call still asks, Once or Deny only');
  ctx.checkEqual(always.view.card.buttons, ['Deny', 'Allow once'], 'the always-ask question shows only Deny and Once, Deny first');
  await ctx.shot(device, `${provider.shotPrefix}chat-modes-full-auto-always-ask`);
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${CARD} button` });
  await answerCard(ctx, device, 'Deny', 8);
  const late = await ctx.ui.invokeResult(device, 'approval_respond', { request_id: always.question.request_id, choice: 'once' });
  ctx.check(!late.ok, `a second answer to the same question is refused: ${JSON.stringify(late).slice(0, 160)}`);
  ctx.step('Full auto: a change ran; an always-ask call asked with Once or Deny; Deny answered first, a later Once was refused');

  const { allowed, denied } = provider;
  ctx.checkEqual(provider.answers(standIns), [allowed, allowed, allowed, allowed, allowed, allowed, allowed, denied], `${provider.name} got each answer the chat gave`);
  ctx.checkEqual(provider.diverged(standIns), null, 'the chat matched the recording');

  const saved = (await ctx.ui.invoke(device, 'chat_saved_latest')).chat?.events ?? [];
  ctx.checkEqual(saved.filter((e) => e.type === 'approval_mode').map((e) => e.mode), ['ask', 'ask_for_changes', 'full_auto'], 'the saved chat keeps its mode and each change');
  ctx.checkEqual(saved.filter((e) => e.type === 'asset_allowed').map((e) => [e.asset_id, e.tool_class]), [['entry:cm-web-01', 'look'], ['entry:cm-db-01', 'act']], 'the saved chat keeps each This asset answer');

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  await ctx.ui.waitForText(device, `Chat with ${provider.name}`);
  const next = await chatView(device);
  ctx.checkEqual([next.mode, next.note], ['full_auto', true], 'the next new chat starts in the mode used last, Full auto, with its note');
  ctx.check((await ctx.ui.bodyText(device)).includes(FULL_AUTO_NOTE), 'the note reads in full');
  await ctx.shot(device, `${provider.shotPrefix}chat-modes-next-chat-last-used`);
  ctx.step('a new chat started in Full auto, the mode used last, with the note under the header');
}
