// Empty start view, a Claude chat with tool calls and approval cards, a Codex chat, keyboard focus.

import {
  CHAT, CARD, MESSAGE_BOX, SEND, answer, chatState, focusStops, bubbleMetrics, headerMetrics, contrastReport, launchReviewDevice, openChatTab, sendAndWaitForReply, sendOnly, waitForCard,
} from './review-kit.mjs';

const CODEX_PROMPT = 'SAY slow150 Hello from the stand-in model, streamed in parts.';

export const start = {
  id: 'start',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['stream-reply'], codexHoldReply: true });
    const d = await launchReviewDevice(ctx, rec, 'st', standIns);
    await openChatTab(ctx, d);
    await rec.shot(d, 'start-claude', 'Empty chat start view, Claude');
    rec.note('start-header', await headerMetrics(d));
    rec.note('contrast-start', await contrastReport(d, 'body', 5.5));

    await ctx.ui.clickText(d, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(d, 'Chat with Codex');
    await rec.shot(d, 'start-codex', 'Empty chat start view, Codex');
    await ctx.ui.clickText(d, 'Claude', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(d, 'Chat with Claude');

    rec.note('focus-start', await focusStops(d, 14));
    await rec.shot(d, 'focus-start', 'Keyboard focus after tabbing through the start view');

    // First message: echo is an unknown tool, so it always asks.
    await sendOnly(ctx, d, 'Call echo with hello.');
    await rec.shot(d, 'claude-sent', 'Right after Send, before any reply');
    await waitForCard(ctx, d);
    await rec.shot(d, 'claude-approval-card', 'Approval card for a tool call (always ask)');
    rec.note('claude-approval-header', await headerMetrics(d));
    await answer(ctx, d, 'Allow once');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 1 && (await chatState(d))?.status === 'ready', { label: 'first reply' });
    await rec.shot(d, 'claude-reply-tool-row', 'Reply with a finished tool call row');
    await d.page.evaluate((chat) => document.querySelectorAll(`${chat} details[data-cv-chat-tool]`).forEach((el) => (el.open = true)), CHAT);
    await rec.shot(d, 'claude-tool-row-open', 'Tool call row expanded');

    await sendOnly(ctx, d, 'Call echo with world.');
    await waitForCard(ctx, d);
    await ctx.ui.clickText(d, 'Deny', { exact: true, selector: `${CARD} button` });
    await ctx.ui.typeInto(d, `${CARD} input[aria-label="Note for the agent"]`, 'do not echo that');
    await rec.shot(d, 'claude-deny-note', 'Deny with a note');
    await ctx.ui.clickText(d, 'Deny with this note', { exact: true, selector: `${CARD} button` });
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 2 && (await chatState(d))?.status === 'ready', { label: 'second reply' });
    await rec.shot(d, 'claude-denied', 'Conversation after a denied call');
    rec.note('bubbles', await bubbleMetrics(d));
    rec.note('contrast-chat', await contrastReport(d, 'body', 5.5));
    rec.note('focus-chat', await focusStops(d, 10));
    await rec.shot(d, 'focus-chat', 'Keyboard focus inside a running chat');

    await ctx.ui.clickSelector(d, `${CHAT} button[aria-label="New chat"]`);
    await ctx.ui.clickText(d, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(d, 'Chat with Codex');
    await ctx.ui.typeInto(d, MESSAGE_BOX, CODEX_PROMPT);
    await ctx.ui.clickSelector(d, SEND);
    await ctx.ui.sleep(900);
    await rec.shot(d, 'codex-working', 'A Codex chat while its reply has not started (working state)');
    standIns.codex.release();
    await ctx.ui.sleep(450);
    await rec.shot(d, 'codex-streaming', 'A Codex reply streaming in');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 1 && (await chatState(d))?.status === 'ready', { label: 'codex reply' });
    await rec.shot(d, 'codex-reply', 'A finished Codex chat');
    rec.note('codex-header', await headerMetrics(d));
  },
};
