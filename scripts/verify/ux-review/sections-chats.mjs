// Approval modes and the Needs you view, the chat list (group, search, pin, rename, archive), rewind.

import {
  CHAT, CARD, LIST, MESSAGE_BOX, MODE, ROW, answer, chatList, chatState, focusStops, launchReviewDevice, openChatTab, rowByTitle, sendAndWaitForReply, sendOnly, waitForCard,
} from './review-kit.mjs';
import { selectOption } from '../lib/ui-forms.mjs';

const APPLE = 'Remember the word APPLE. Reply ok.';
const BANANA = 'Remember the word BANANA. Reply ok.';
const CHERRY = 'Remember the word CHERRY. Reply ok.';
const CODEX_PROMPT = 'SAY slow150 Hello from the stand-in model, streamed in parts.';
const NEEDS_YOU_TAB = `${LIST} [role=tab][data-value="needs_you"]`;
const ALL_TAB = `${LIST} [role=tab][data-value="all"]`;
const DIALOG = '[role="dialog"]';

async function quiet(ctx, d, text, replies) {
  await sendOnly(ctx, d, text);
  await ctx.ui.waitFor(async () => {
    const s = await chatState(d);
    return s?.agent.length === replies && s.status === 'ready' && !s.card;
  }, { label: `quiet reply ${replies}` });
}

export const modes = {
  id: 'modes',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['chat-modes'] });
    const d = await launchReviewDevice(ctx, rec, 'mo', standIns);
    await openChatTab(ctx, d);
    await ctx.ui.waitFor(async () => (await d.page.$(MODE)) !== null, { label: 'the mode select' });

    await selectOption(d, MODE, 'full_auto');
    await rec.shot(d, 'mode-new-chat-full-auto', 'New chat set to Full auto: warning colour and note');
    await selectOption(d, MODE, 'ask');

    await sendOnly(ctx, d, 'Look at web-01.');
    await waitForCard(ctx, d);
    await rec.shot(d, 'mode-ask-card', 'Ask mode: approval card with Once, This asset, Deny');
    await ctx.ui.clickSelector(d, NEEDS_YOU_TAB);
    await rec.shot(d, 'needs-you-ask', 'Needs you view with one waiting question (Ask)');
    await ctx.ui.clickSelector(d, ALL_TAB);
    await answer(ctx, d, 'This asset');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 1 && !(await chatState(d))?.card, { label: 'reply 1' });
    await rec.shot(d, 'needs-you-empty-after', 'Chat after answering with This asset');

    await sendOnly(ctx, d, 'Note that web-01 is patched.');
    await waitForCard(ctx, d);
    await answer(ctx, d, 'Allow once');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 2 && !(await chatState(d))?.card, { label: 'reply 2' });
    await quiet(ctx, d, 'Look at web-01 again.', 3);

    await selectOption(d, MODE, 'ask_for_changes');
    await quiet(ctx, d, 'Look at db-01.', 4);
    await sendOnly(ctx, d, 'Note on db-01 that it is tuned.');
    await waitForCard(ctx, d);
    await rec.shot(d, 'mode-ask-for-changes-card', 'Ask for changes mode: card for a change');
    await answer(ctx, d, 'This asset');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 5 && !(await chatState(d))?.card, { label: 'reply 5' });
    await quiet(ctx, d, 'Note on db-01 that it is tuned again.', 6);

    await selectOption(d, MODE, 'full_auto');
    await rec.shot(d, 'mode-full-auto-chat', 'A running chat in Full auto (header colour)');
    await quiet(ctx, d, 'Note on app-01 that it runs by itself.', 7);
    await sendOnly(ctx, d, 'Delete the old credential.');
    await waitForCard(ctx, d);
    await rec.shot(d, 'mode-full-auto-always-ask', 'Full auto: an always-ask card (Once, Deny)');
    await ctx.ui.clickSelector(d, NEEDS_YOU_TAB);
    await rec.shot(d, 'needs-you-always-ask', 'Needs you view with an always-ask question');
    await ctx.ui.clickSelector(d, ALL_TAB);
    await ctx.ui.clickText(d, 'Deny', { exact: true, selector: `${CARD} button` });
    await ctx.ui.clickText(d, 'Deny', { exact: true, selector: `${CARD} button` });
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 8 && !(await chatState(d))?.card, { label: 'reply 8' });
    await rec.shot(d, 'mode-long-chat', 'A longer chat with eight turns of tool rows');
    await ctx.ui.clickSelector(d, NEEDS_YOU_TAB);
    await rec.shot(d, 'needs-you-empty', 'Needs you view with nothing waiting');
  },
};

export const list = {
  id: 'list',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind', 'fork-rewind'], codex: ['stream-reply'] });
    const d = await launchReviewDevice(ctx, rec, 'li', standIns);
    await openChatTab(ctx, d);
    await sendAndWaitForReply(ctx, d, APPLE, 1);
    await ctx.ui.clickText(d, 'New chat', { exact: true, selector: `${LIST} button` });
    await ctx.ui.clickText(d, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(d, 'Chat with Codex');
    await sendAndWaitForReply(ctx, d, CODEX_PROMPT, 1);
    await ctx.ui.clickText(d, 'New chat', { exact: true, selector: `${LIST} button` });
    await ctx.ui.waitForText(d, 'Chat with Codex');
    await rec.shot(d, 'list-new-chat-after-codex', 'New chat right after a Codex chat opens on Codex');
    await ctx.ui.clickText(d, 'Claude', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(d, 'Chat with Claude');
    await sendAndWaitForReply(ctx, d, 'A much longer first message so the title in the chat list has to be cut off somewhere sensible, please.', 1);
    await rec.shot(d, 'list-three-chats', 'Chat list with three chats under Today');

    const apple = await rowByTitle(d, APPLE);
    const codex = await rowByTitle(d, CODEX_PROMPT);
    await d.page.hover(`${ROW(apple.id)} [data-cv-chat-row]`);
    await rec.shot(d, 'list-row-hover', 'A chat row on hover: pin, archive and more buttons appear');
    await ctx.ui.clickSelector(d, `${ROW(apple.id)} button[aria-label="Pin"]`);
    await ctx.ui.waitFor(async () => (await chatList(d)).some((g) => g.group === 'pinned'), { label: 'Pinned group' });
    await rec.shot(d, 'list-pinned', 'A pinned chat in its own group');
    await d.page.hover(`${ROW(apple.id)} [data-cv-chat-row]`);
    await ctx.ui.clickSelector(d, `${ROW(apple.id)} button[aria-label="More"]`);
    await ctx.ui.waitForText(d, 'Rename');
    await rec.shot(d, 'list-more-menu', 'The More menu on a chat: Rename and Delete only');
    await ctx.ui.clickText(d, 'Rename', { exact: true });
    await ctx.ui.waitFor(async () => (await d.page.$(DIALOG)) !== null, { label: 'rename dialog' });
    await rec.shot(d, 'list-rename-dialog', 'Rename dialog');
    await ctx.ui.pressKey(d, 'Escape');

    await d.page.hover(`${ROW(codex.id)} [data-cv-chat-row]`);
    await ctx.ui.clickSelector(d, `${ROW(codex.id)} button[aria-label="Archive"]`);
    await ctx.ui.sleep(100);
    await rec.shot(d, 'list-archived-toast', 'After Archive: toast with Undo, and the Archived foot toggle');
    await ctx.ui.sleep(2500);
    await ctx.ui.clickSelector(d, `${LIST} [data-cv-chat-archived-toggle]`);
    await rec.shot(d, 'list-archived-open', 'The Archived group opened');
    await ctx.ui.clickSelector(d, `${LIST} [data-cv-chat-archived-toggle]`);

    await ctx.ui.typeInto(d, `${LIST} input[aria-label="Search chats"]`, 'APPLE');
    await ctx.ui.sleep(700);
    await rec.shot(d, 'list-search-hit', 'Search by a word inside a chat');
    await ctx.ui.typeInto(d, `${LIST} input[aria-label="Search chats"]`, 'zzzzqq');
    await ctx.ui.sleep(700);
    await rec.shot(d, 'list-search-empty', 'Search with no match');
    await ctx.ui.typeInto(d, `${LIST} input[aria-label="Search chats"]`, '');
    await ctx.ui.sleep(500);

    await d.page.hover(`${ROW(apple.id)} [data-cv-chat-row]`);
    await ctx.ui.clickSelector(d, `${ROW(apple.id)} button[aria-label="More"]`);
    await ctx.ui.clickText(d, 'Delete', { exact: true });
    await ctx.ui.waitFor(async () => (await d.page.$(DIALOG)) !== null, { label: 'delete dialog' });
    await rec.shot(d, 'list-delete-dialog', 'Delete chat confirmation');
    await ctx.ui.pressKey(d, 'Escape');
    rec.note('list-rows', await chatList(d));
    await d.page.evaluate((list) => document.querySelector(`${list} input[aria-label="Search chats"]`)?.focus(), LIST);
    rec.note('focus-list', await focusStops(d, 9));
    await rec.shot(d, 'focus-list', 'Keyboard focus walking the chat list');
  },
};

const MARKER = (how) => `${CHAT} [data-cv-chat-part="${how}"]`;

export const rewind = {
  id: 'rewind',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind-switch-back'] });
    const d = await launchReviewDevice(ctx, rec, 'rw', standIns);
    await openChatTab(ctx, d);
    for (const [i, text] of [APPLE, BANANA, CHERRY].entries()) await sendAndWaitForReply(ctx, d, text, i + 1);
    await ctx.ui.clickSelector(d, `${CHAT} button[aria-label="Message actions"]`, { index: 1 });
    await rec.shot(d, 'rewind-menu', 'The ... under a message opens Copy and Rewind to here');
    await ctx.ui.clickText(d, 'Rewind to here', { exact: true, selector: '[role=menu] [role=menuitem]' });
    await ctx.ui.waitFor(async () => (await d.page.evaluate((s) => document.querySelector(s)?.innerText ?? '', DIALOG)).includes('kept as a hidden part'), { label: 'rewind dialog' });
    await rec.shot(d, 'rewind-confirm', 'Rewind confirmation dialog');
    await ctx.ui.clickText(d, 'Rewind', { exact: true, selector: `${DIALOG} button` });
    await ctx.ui.waitFor(async () => (await d.page.$(MARKER('rewound'))) !== null, { label: 'rewind marker' });
    await rec.shot(d, 'rewind-done', 'After the rewind: marker line and the text back in the box');
    await ctx.ui.typeInto(d, MESSAGE_BOX, '');
    await sendAndWaitForReply(ctx, d, 'List every word I asked you to remember, comma separated, nothing else.', 2);
    await ctx.ui.clickText(d, 'Show hidden part', { exact: true, selector: `${MARKER('rewound')} button` });
    await ctx.ui.sleep(400);
    await rec.shot(d, 'rewind-hidden-part', 'The hidden part shown at its marker');
    await ctx.ui.clickText(d, 'Switch back to this version', { exact: true, selector: `${MARKER('rewound')} button` });
    await ctx.ui.waitFor(async () => (await d.page.$(MARKER('switched_back'))) !== null, { label: 'switched back' });
    await rec.shot(d, 'rewind-switched-back', 'After switching back to the hidden version');
  },
};
