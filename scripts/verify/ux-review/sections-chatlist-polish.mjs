// Owner notes of 2026-12-12: the hover actions of a chat row end in a hard edge over the title, the button that
// shows the hidden Chats pane is a list icon, and the tab bar should read Home, Chat, then the sessions.

import path from 'node:path';
import sharp from 'sharp';
import { LIST, ROW, launchReviewDevice, openChatTab, rowByTitle, sendAndWaitForReply } from './review-kit.mjs';

const FIRST = 'connect to home server and check if all containers are healthy and report back';
const SECOND = 'Remember the word APPLE. Reply ok.';
const ROW_BUTTON = '[data-cv-chat-row]';

async function zoom(rec, d, name, what, selector, pad = 6) {
  const file = await rec.shot(d, name, what);
  const box = await d.page.evaluate((sel) => {
    const r = document.querySelector(sel)?.getBoundingClientRect();
    return r ? { x: r.x, y: r.y, w: r.width, h: r.height } : null;
  }, selector);
  if (!box) return;
  const left = Math.max(0, Math.floor(box.x - pad));
  const top = Math.max(0, Math.floor(box.y - pad));
  const src = path.join(rec.outDir, file);
  const meta = await sharp(src).metadata();
  const width = Math.min(meta.width - left, Math.ceil(box.w + pad * 2));
  const height = Math.min(meta.height - top, Math.ceil(box.h + pad * 2));
  const out = file.replace(/\.png$/, '-zoom.png');
  await sharp(src).extract({ left, top, width, height }).resize({ width: width * 2 }).toFile(path.join(rec.outDir, out));
  rec.shots.push({ file: out, what: `${what} (2x crop)` });
}

export const chatlistPolish = {
  id: 'chatlist-polish',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind', 'fork-rewind'], codex: ['stream-reply'] });
    const d = await launchReviewDevice(ctx, rec, 'cp', standIns);
    await openChatTab(ctx, d);
    await sendAndWaitForReply(ctx, d, FIRST, 1);
    await ctx.ui.clickText(d, 'New chat', { exact: true, selector: `${LIST} button` });
    await ctx.ui.waitForText(d, 'Chat with');
    await sendAndWaitForReply(ctx, d, SECOND, 1);

    const tabs = await d.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((t) => t.getAttribute('data-cv-tab')));
    rec.note('tab-order', tabs);
    await zoom(rec, d, 'tabbar', 'Tab bar: Home, then Chat', '[data-tabbar]', 0);

    const first = await rowByTitle(d, FIRST);
    const open = await rowByTitle(d, SECOND);
    await d.page.hover(`${ROW(first.id)} ${ROW_BUTTON}`);
    await zoom(rec, d, 'row-hover', 'A chat row on hover (not the open chat): the title fades out before the actions', ROW(first.id));
    await d.page.hover(`${ROW(open.id)} ${ROW_BUTTON}`);
    await zoom(rec, d, 'row-hover-open', 'The open chat row on hover: the fade matches the selected color', ROW(open.id));
    await d.page.mouse.move(700, 500);

    await ctx.ui.clickSelector(d, 'button[aria-label="Hide chats"]');
    await ctx.ui.sleep(500);
    await zoom(rec, d, 'chats-hidden', 'Chats pane hidden: the Show chats button is a sidebar icon', '[data-tabbar]', 0);
    await ctx.ui.clickSelector(d, 'button[data-cv-show-chats]');
    await ctx.ui.sleep(500);
    await zoom(rec, d, 'chats-shown', 'Chats pane back: Hide chats is the matching sidebar icon', '[data-cv-shell-chats]', 0);
  },
};
