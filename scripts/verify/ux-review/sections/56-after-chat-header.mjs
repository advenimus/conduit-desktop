import { shot } from '../shotlib.mjs';
import { mainEval, sleep } from '../../lib/ui.mjs';

const header = (d) => d.page.evaluate(() => {
  const h = document.querySelector('[data-cv-chat-header]');
  if (!h) return null;
  const r = h.getBoundingClientRect();
  return { height: Math.round(r.height), title: h.querySelector('h1')?.textContent, controls: [...h.querySelectorAll('select, [data-cv-chat-reach], [data-cv-chat-provider]')].map((c) => ({ label: c.getAttribute('aria-label') || c.innerText?.slice(0, 20), w: Math.round(c.getBoundingClientRect().width), right: Math.round(c.getBoundingClientRect().right) })), headerRight: Math.round(r.right), reachChips: [...h.querySelectorAll('[data-cv-chat-reach-chip]')].map((c) => c.textContent), emptyStateReach: document.querySelectorAll('[data-cv-chat] [data-cv-chat-reach-picker]').length };
});

export default async (h) => {
  const { d } = h;
  const out = { normal: await header(d) };
  await shot(h, 'after-v12-chat-header-1440');
  await mainEval(d, ({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getMinimumSize()[0] === 1024);
    win.setContentSize(size[0], size[1]);
    return win.getContentSize();
  }, [1024, 700], { label: 'resize small' });
  await sleep(900);
  out.small = await header(d);
  await shot(h, 'after-v12-chat-header-1024');
  await mainEval(d, ({ BrowserWindow }, size) => {
    const win = BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.getMinimumSize()[0] === 1024);
    win.setContentSize(size[0], size[1]);
    return win.getContentSize();
  }, [1440, 900], { label: 'resize back' });
  await sleep(600);
  return out;
};
