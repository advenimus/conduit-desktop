// Owner note of 2026-12-11: the chat header is squished; the model, effort, approval mode and reach move to
// the message box, with one model button and its menu. Works on the code before and after the move: the
// picker steps run only when the model button is there.

import { mainEval } from '../lib/ui.mjs';
import { CHAT, launchReviewDevice, openChatTab, sendAndWaitForReply } from './review-kit.mjs';

const PICKER = `${CHAT} button[data-cv-chat-model]`;
const NARROW = 400;

function setPaneWidth(d, width) {
  return d.page.evaluate(({ chat, width: w }) => {
    const root = document.querySelector(chat);
    if (w === null) {
      root.style.removeProperty('width');
      root.style.removeProperty('flex');
    } else {
      root.style.setProperty('width', `${w}px`, 'important');
      root.style.setProperty('flex', 'none', 'important');
    }
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, { chat: CHAT, width });
}

// The list a real Claude Code 2.1 sends in its start-up answer (owner screenshot of 2026-12-11). The
// stand-ins list only the recorded model, so the review replays this one into the chat to show More models.
const REAL_CLAUDE_LIST = [
  { value: 'default', label: 'Default (recommended)', description: 'Opus 5.5 · For complex work and everyday tasks' },
  { value: 'opus', label: 'Opus 5.5', description: 'For complex work and everyday tasks' },
  { value: 'fable', label: 'Fable 5.2', description: 'For your toughest challenges' },
  { value: 'sonnet', label: 'Sonnet 5.5', description: 'Most efficient for simpler tasks' },
  { value: 'haiku', label: 'Haiku 5.5', description: 'Fastest for quick answers' },
  ...[
    ['claude-fable-5-1', 'Fable 5.1'], ['claude-haiku-4-5', 'Haiku 4.5'], ['claude-sonnet-5', 'Sonnet 5'], ['claude-opus-5', 'Opus 5'],
    ['claude-fable-5', 'Fable 5'], ['claude-opus-4-8', 'Opus 4.8'], ['claude-opus-4-7', 'Opus 4.7'], ['claude-opus-4-6', 'Opus 4.6'],
    ['claude-sonnet-4-6', 'Sonnet 4.6'], ['claude-mythos-5-2', 'Mythos 5.2'], ['claude-mythos-5-1', 'Mythos 5.1'],
  ].map(([value, label]) => ({ value, label })),
];

async function openMenu(ctx, d) {
  if ((await d.page.$(PICKER)) === null) return false;
  if ((await d.page.$('[data-cv-chat-model-menu]')) === null) await ctx.ui.clickSelector(d, PICKER);
  await ctx.ui.waitFor(async () => (await d.page.$('[data-cv-chat-model-menu]')) !== null, { label: 'the model menu' });
  return true;
}

async function closeMenu(ctx, d) {
  while ((await d.page.$('[data-cv-chat-model-menu]')) !== null) {
    await d.page.keyboard.press('Escape');
    await ctx.ui.sleep(300);
  }
}

async function withPickerOpen(ctx, d, rec, name, what) {
  if (!(await openMenu(ctx, d))) return;
  await rec.shot(d, name, what);
  await closeMenu(ctx, d);
}

/** The menu with the side menu `id` open from its row, as a pointer opens it. */
async function withFlyoutOpen(ctx, d, rec, id, name, what) {
  if (!(await openMenu(ctx, d))) return;
  const row = `[data-cv-chat-model-menu] [data-cv-chat-flyout="${id}"]`;
  if ((await d.page.$(row)) === null) return closeMenu(ctx, d);
  await d.page.hover(row);
  await ctx.ui.waitFor(async () => (await d.page.$(`[data-cv-chat-flyout-panel="${id}"]`)) !== null, { label: `the ${id} side menu` });
  await rec.shot(d, name, what);
  rec.note(`${name}-fits`, await d.page.evaluate(() => {
    const inside = (el) => {
      const r = el.getBoundingClientRect();
      return r.left >= 0 && r.top >= 0 && r.right <= window.innerWidth && r.bottom <= window.innerHeight;
    };
    return [...document.querySelectorAll('[data-cv-chat-model-menu], [data-cv-chat-flyout-panel]')].every(inside);
  }));
  await closeMenu(ctx, d);
}

async function replayRealList(d) {
  const chatId = await d.page.evaluate(() => document.querySelector('[data-cv-chat-entry][data-cv-chat-open]')?.getAttribute('data-cv-chat-entry') ?? null);
  if (chatId === null) return false;
  await mainEval(d, ({ BrowserWindow }, payload) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('.html'));
    win.webContents.send('chat:event', payload);
  }, { chatId, event: { type: 'model', current: 'sonnet', choices: REAL_CLAUDE_LIST } }, { label: 'replay the real model list' });
  return true;
}

export const chatPicker = {
  id: 'chat-picker',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
    const d = await launchReviewDevice(ctx, rec, 'cp', standIns);
    await openChatTab(ctx, d);
    await rec.shot(d, 'picker-new-chat', 'A new chat at the normal width');
    await withPickerOpen(ctx, d, rec, 'picker-new-chat-menu', 'The model menu of a new chat');
    await withFlyoutOpen(ctx, d, rec, 'effort', 'picker-new-chat-effort', 'Effort opened beside the menu of a new chat');
    await withFlyoutOpen(ctx, d, rec, 'codex', 'picker-new-chat-codex', 'Codex opened beside the menu of a new Claude chat');
    await setPaneWidth(d, NARROW);
    await rec.shot(d, 'picker-new-chat-narrow', `A new chat in a ${NARROW}px pane`);
    await setPaneWidth(d, null);

    await sendAndWaitForReply(ctx, d, 'Remember the word APPLE. Reply ok.', 1);
    await rec.shot(d, 'picker-started', 'A started Claude chat at the normal width');
    await withPickerOpen(ctx, d, rec, 'picker-started-menu', 'The model menu of a started Claude chat');
    await setPaneWidth(d, NARROW);
    await rec.shot(d, 'picker-started-narrow', `A started Claude chat in a ${NARROW}px pane`);
    await withPickerOpen(ctx, d, rec, 'picker-started-narrow-menu', `The model menu in a ${NARROW}px pane`);
    await setPaneWidth(d, null);

    if (await replayRealList(d)) {
      await ctx.ui.waitFor(async () => (await d.page.$(`${PICKER}[data-cv-chat-model="sonnet"]`)) !== null, { label: 'the replayed list' });
      await withPickerOpen(ctx, d, rec, 'picker-real-list-menu', 'A started Claude chat with the model list a real Claude Code sends');
      await withFlyoutOpen(ctx, d, rec, 'more', 'picker-real-list-more', 'More models opened beside the menu');
      await withFlyoutOpen(ctx, d, rec, 'effort', 'picker-real-list-effort', 'Effort opened beside the menu');
      await withFlyoutOpen(ctx, d, rec, 'codex', 'picker-real-list-codex', 'Codex opened beside the menu of a started Claude chat');
      await setPaneWidth(d, NARROW);
      await withFlyoutOpen(ctx, d, rec, 'more', 'picker-real-list-narrow-more', `More models in a ${NARROW}px pane`);
      await setPaneWidth(d, null);
    }
  },
};
