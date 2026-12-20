// Owner notes of 2026-12-10: the gap under a pane header, and the whole window sliding when a layout box overflows it.

import { CHAT, injectChatEvent, launchReviewDevice, openChatTab, sendAndWaitForReply, currentChatId } from './review-kit.mjs';

const SHELL_ROOT = '[data-cv-app-shell], .flex.flex-col.h-screen';
const OVERFLOW_PX = 2000;
const SLIDE_PX = 95;

/** Where the document sits, and how tall it is against the window. */
export function windowScrollProbe(d) {
  return d.page.evaluate(() => {
    const se = document.scrollingElement;
    const before = se.scrollTop;
    window.scrollBy(0, 200);
    const moved = se.scrollTop - before;
    se.scrollTop = before;
    return { top: se.scrollTop, scrollHeight: se.scrollHeight, innerHeight: window.innerHeight, scrollByMoved: moved };
  });
}

/** Pixels between the bottom of a pane header and the top of the control under it. */
function gapUnder(d, paneSelector, controlSelector, aboveSelector = '[data-cv-pane-header], [data-cv-sidebar-header]') {
  return d.page.evaluate(({ pane, control, above }) => {
    const root = document.querySelector(pane);
    const head = root?.querySelector(above);
    const el = root?.querySelector(control);
    if (!head || !el) return null;
    return Math.round((el.getBoundingClientRect().top - head.getBoundingClientRect().bottom) * 10) / 10;
  }, { pane: paneSelector, control: controlSelector, above: aboveSelector });
}

async function spacing(ctx, d, rec) {
  const wide = (await d.page.$('[data-cv-shell-chats]')) !== null;
  if (wide) {
    rec.note('gap-chats-new-chat', await gapUnder(d, '[data-cv-shell-chats]', '[data-cv-chat-list-head] button'));
    rec.note('gap-vaults-search', await gapUnder(d, '[data-cv-shell-vaults]', '[data-cv-sidebar-search]'));
    await rec.shot(d, 'owner-spacing-panes', 'Chats and Vaults panes: the gap under each header');
    return;
  }
  rec.note('gap-rail-chats-header-to-switch', await gapUnder(d, '[data-cv-shell-rail]', '[role="radiogroup"]'));
  rec.note('gap-rail-chats-switch-to-new-chat', await gapUnder(d, '[data-cv-shell-rail]', '[data-cv-chat-list-head] button', '[role="radiogroup"]'));
  await rec.shot(d, 'owner-spacing-rail-chats', 'The single rail on Chats');
  await ctx.ui.clickText(d, 'Vaults', { exact: true, selector: '[data-cv-shell-rail] [role="radio"]' });
  await ctx.ui.sleep(400);
  rec.note('gap-rail-vaults-header-to-search', await gapUnder(d, '[data-cv-shell-rail]', '[data-cv-sidebar-search]', '[data-cv-sidebar-header]'));
  await rec.shot(d, 'owner-spacing-rail-vaults', 'The single rail on Vaults');
  await ctx.ui.clickText(d, 'Chats', { exact: true, selector: '[data-cv-shell-rail] [role="radio"]' });
}

async function openChatBesideSession(ctx, d) {
  await openChatTab(ctx, d);
  await sendAndWaitForReply(ctx, d, 'Open a shell and look around.', 1);
  const chatId = await currentChatId(ctx, d);
  const agent = await ctx.connectMcp(d);
  const { session_id: shell } = await agent.callTool('local_shell_create', {});
  await agent.callToolRaw('terminal_execute', { connection_id: shell, command: 'echo hello from the agent' });
  await injectChatEvent(d, { chatId, event: { type: 'tool_call', id: 'ux-open', name: 'mcp__conduit__local_shell_create', input: {} } });
  await injectChatEvent(d, { chatId, event: { type: 'tool_result', id: 'ux-open', output: JSON.stringify({ session_id: shell }), isError: false } });
  await injectChatEvent(d, { chatId, event: { type: 'text_delta', text: 'I opened a shell.' } });
  await ctx.ui.clickSelector(d, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await d.page.$(`${CHAT} [data-cv-session-card="agent"]`)) !== null, { label: 'agent session card' });
  await ctx.ui.clickText(d, 'Take over', { exact: true, selector: `${CHAT} [data-cv-session-card] button` });
  await ctx.ui.sleep(1500);
}

/** A layout box that outgrows the window, as a missing min-height rule on any pane would make. */
function overflowShell(d) {
  return d.page.evaluate(({ root, px }) => {
    const shell = document.querySelector(root);
    const box = document.createElement('div');
    box.setAttribute('data-cv-test-overflow', '');
    box.style.cssText = 'flex:none;height:0;width:0';
    const inner = document.createElement('div');
    inner.style.cssText = `height:${px}px;width:10px`;
    box.appendChild(inner);
    shell.appendChild(box);
  }, { root: SHELL_ROOT, px: OVERFLOW_PX });
}

function slideWindow(d) {
  return d.page.evaluate((slide) => {
    window.scrollTo(0, slide);
    return document.scrollingElement.scrollTop;
  }, SLIDE_PX);
}

function scrollBoxIntoView(d) {
  return d.page.evaluate(() => {
    document.querySelector('[data-cv-test-overflow]')?.scrollIntoView({ block: 'end' });
    return document.scrollingElement.scrollTop;
  });
}

export const ownerNotes = {
  id: 'owner-notes',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
    const d = await launchReviewDevice(ctx, rec, 'on', standIns);
    await spacing(ctx, d, rec);
    if (rec.size !== 'normal') return;
    await openChatBesideSession(ctx, d);
    rec.note('window-scroll-at-rest', await windowScrollProbe(d));
    await rec.shot(d, 'owner-window-at-rest', 'Chat beside a live session, at rest');
    await overflowShell(d);
    await ctx.ui.sleep(300);
    rec.note('window-scroll-with-overflow', await windowScrollProbe(d));
    rec.note('window-slid-to', await slideWindow(d));
    await ctx.ui.sleep(300);
    await rec.shot(d, 'owner-window-overflowed', 'A box overflows the shell, then the page is scrolled by 95px');
    rec.note('window-after-scrollIntoView', await scrollBoxIntoView(d));
    console.log('[owner-notes]', JSON.stringify(rec.notes.filter((n) => n.key.includes('window') || n.key.includes('gap'))));
  },
};
