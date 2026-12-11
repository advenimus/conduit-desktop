// The chat header and the message box's controls stay inside the pane at any width. A chat on the
// provider stand-in is opened, the chat pane is narrowed step by step (as it is when a session opens
// beside it), and each control is measured in the real layout against its own bar's edges.

import { vaultAt } from './scenario-helpers.mjs';

const PASSWORD = 'verify-chat-header-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const WIDTHS = [340, 440, 600, 760, 1000];

function measureBars(device, width) {
  return device.page.evaluate(({ chat, width: w }) => {
    const root = document.querySelector(chat);
    root.style.setProperty('width', `${w}px`, 'important');
    root.style.setProperty('flex', 'none', 'important');
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(() => {
      const measure = (bar) => {
        const box = bar.getBoundingClientRect();
        const out = [];
        for (const el of bar.querySelectorAll('*')) {
          const r = el.getBoundingClientRect();
          if (r.width === 0 || r.height === 0 || getComputedStyle(el).display === 'none' || el.closest('.sr-only')) continue;
          if (r.right > box.right + 1 || r.left < box.left - 1) out.push({ what: el.getAttribute('aria-label') ?? el.getAttribute('data-cv-chat-title') ?? el.tagName, left: Math.round(r.left - box.left), right: Math.round(r.right - box.right) });
        }
        const pick = (sel) => {
          const el = bar.querySelector(sel);
          const r = el?.getBoundingClientRect();
          return r ? { inside: r.left >= box.left - 1 && r.right <= box.right + 1, shown: r.width > 0 } : null;
        };
        return { box, out, pick, scrolls: bar.scrollWidth > bar.clientWidth + 1 };
      };
      const header = measure(root.querySelector('[data-cv-chat-header]'));
      const controls = measure(root.querySelector('[data-cv-chat-controls]'));
      resolve({
        width: Math.round(header.box.width),
        controlsHeight: Math.round(controls.box.height),
        scrolls: header.scrolls || controls.scrolls,
        outside: [...header.out, ...controls.out].slice(0, 6),
        newChat: header.pick('button[aria-label="New chat"]'),
        continueIn: header.pick('[data-cv-chat-continue-in]'),
        mode: controls.pick('[data-cv-chat-mode]'),
        model: controls.pick('button[data-cv-chat-model]'),
        reach: controls.pick('[data-cv-chat-reach]'),
        send: controls.pick('button[aria-label="Send"]'),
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
    const m = await measureBars(device, width);
    seen.push(`${width}px (controls ${m.controlsHeight}px high)`);
    ctx.checkEqual(m.outside, [], `at ${width}px no control of the header or the message box is past the pane's edge`);
    ctx.check(!m.scrolls, `at ${width}px neither bar scrolls sideways`);
    ctx.check(m.newChat?.inside === true && m.continueIn?.inside === true, `at ${width}px New chat and Continue in are inside the header: ${JSON.stringify(m)}`);
    ctx.check([m.model, m.mode, m.reach, m.send].every((c) => c?.inside === true && c.shown), `at ${width}px the model button, approval mode, reach and Send are shown inside the message box: ${JSON.stringify(m)}`);
    if (width === WIDTHS[0]) await ctx.shot(device, 'chat-header-narrow');
  }
  ctx.step(`the header and the message box's controls fit at every width: ${seen.join(', ')}`);
}
