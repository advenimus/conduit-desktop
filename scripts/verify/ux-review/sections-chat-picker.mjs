// Owner note of 2026-12-11: the chat header is squished; the model, effort, approval mode and reach move to
// the message box, with one model button and its menu. Works on the code before and after the move: the
// picker steps run only when the model button is there.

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

async function withPickerOpen(ctx, d, rec, name, what) {
  if ((await d.page.$(PICKER)) === null) return;
  await ctx.ui.clickSelector(d, PICKER);
  await ctx.ui.waitFor(async () => (await d.page.$('[data-cv-chat-model-menu]')) !== null, { label: 'the model menu' });
  await rec.shot(d, name, what);
  await d.page.keyboard.press('Escape');
  await ctx.ui.sleep(300);
}

export const chatPicker = {
  id: 'chat-picker',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
    const d = await launchReviewDevice(ctx, rec, 'cp', standIns);
    await openChatTab(ctx, d);
    await rec.shot(d, 'picker-new-chat', 'A new chat at the normal width');
    await withPickerOpen(ctx, d, rec, 'picker-new-chat-menu', 'The model menu of a new chat');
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
  },
};
