// The chat header keeps every control inside the pane at any width. A chat on the provider stand-in is
// opened, the chat pane is narrowed step by step (as it is when a session opens beside it), and each
// control of the header is measured in the real layout against the header's own edges.

import { vaultAt } from './scenario-helpers.mjs';

const PASSWORD = 'verify-chat-header-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const WIDTHS = [340, 440, 600, 760, 1000];

function measureHeader(device, width) {
  return device.page.evaluate(({ chat, width: w }) => {
    const root = document.querySelector(chat);
    root.style.setProperty('width', `${w}px`, 'important');
    root.style.setProperty('flex', 'none', 'important');
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const header = root.querySelector('[data-cv-chat-header]');
      const box = header.getBoundingClientRect();
      const out = [];
      for (const el of header.querySelectorAll('*')) {
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0 || getComputedStyle(el).display === 'none') continue;
        if (r.right > box.right + 1 || r.left < box.left - 1) out.push({ what: el.getAttribute('aria-label') ?? el.getAttribute('data-cv-chat-title') ?? el.tagName, left: Math.round(r.left - box.left), right: Math.round(r.right - box.right) });
      }
      const pick = (sel) => {
        const el = header.querySelector(sel);
        const r = el?.getBoundingClientRect();
        return r ? { inside: r.left >= box.left - 1 && r.right <= box.right + 1, shown: r.width > 0 } : null;
      };
      resolve({
        width: Math.round(box.width),
        scrolls: header.scrollWidth > header.clientWidth + 1,
        outside: out.slice(0, 6),
        newChat: pick('button[aria-label="New chat"]'),
        continueIn: pick('[data-cv-chat-continue-in]'),
        mode: pick('[data-cv-chat-mode]'),
        model: pick('[data-cv-chat-model]'),
        effort: pick('[data-cv-chat-effort]'),
      });
    })));
  }, { chat: CHAT, width });
}

export async function headerFitsNarrowPane(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await ctx.launchDevice('ch30', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch30'), PASSWORD);
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.typeInto(device, MESSAGE_BOX, 'Remember the word APPLE. Reply ok.');
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(
    async () => (await device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status'), CHAT)) === 'ready',
    { label: 'the reply, so the header holds every control' },
  );

  const seen = [];
  for (const width of WIDTHS) {
    const m = await measureHeader(device, width);
    seen.push(`${width}px (header ${m.width}px)`);
    ctx.checkEqual(m.outside, [], `at ${width}px no header control is past the pane's edge`);
    ctx.check(!m.scrolls, `at ${width}px the header does not scroll sideways`);
    ctx.check(m.newChat?.inside === true && m.continueIn?.inside === true && m.mode?.inside === true, `at ${width}px New chat, Continue in and the approval mode are inside the pane: ${JSON.stringify(m)}`);
    ctx.check(m.effort?.inside === true && m.effort.shown, `at ${width}px the effort picker is shown and inside the pane: ${JSON.stringify(m.effort)}`);
    if (width === WIDTHS[0]) await ctx.shot(device, 'chat-header-narrow');
  }
  ctx.step(`the header fits at every width: ${seen.join(', ')}`);
}
