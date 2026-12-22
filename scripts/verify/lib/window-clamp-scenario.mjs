// The app shell is exactly the window: with a chat open beside a live session, a box that outgrows the
// shell must not make the window itself scroll, whether the wheel, a script or focus asks for it.

import { vaultAt } from './scenario-helpers.mjs';

const PASSWORD = 'verify-window-clamp-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const SHELL = '[data-cv-app-shell]';
const OVERFLOW_PX = 2000;
const SLIDE_PX = 95;

function pageState(device) {
  return device.page.evaluate(() => {
    const se = document.scrollingElement;
    return { top: se.scrollTop, scrollHeight: se.scrollHeight, innerHeight: window.innerHeight };
  });
}

async function openChatBesideSession(ctx, device) {
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.typeInto(device, MESSAGE_BOX, 'Open a shell and look around.');
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(
    async () => (await device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status'), CHAT)) === 'ready',
    { label: 'the chat reply' },
  );
  const agent = await ctx.connectMcp(device);
  const { session_id: shell } = await agent.callTool('local_shell_create', {});
  await agent.callToolRaw('terminal_execute', { connection_id: shell, command: 'echo hello from the agent' });
  await ctx.ui.waitFor(async () => (await device.page.$('[data-cv-driven-session] [data-cv-terminal-inset]')) !== null, { label: 'the session beside the chat' });
}

export async function windowNeverSlides(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await ctx.launchDevice('ch39', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch39'), PASSWORD);
  await openChatBesideSession(ctx, device);

  const rest = await pageState(device);
  ctx.check(rest.top === 0 && rest.scrollHeight === rest.innerHeight, `at rest the page is exactly the window: ${JSON.stringify(rest)}`);

  await device.page.evaluate(({ shell, px }) => {
    const box = document.createElement('div');
    box.setAttribute('data-cv-test-overflow', '');
    box.style.cssText = 'flex:none;height:0;width:0';
    const inner = document.createElement('div');
    inner.style.cssText = `height:${px}px;width:10px`;
    box.appendChild(inner);
    document.querySelector(shell).appendChild(box);
  }, { shell: SHELL, px: OVERFLOW_PX });

  const outgrown = await pageState(device);
  ctx.check(outgrown.scrollHeight <= outgrown.innerHeight, `a box taller than the window leaves the page as tall as the window: ${JSON.stringify(outgrown)}`);

  await device.page.mouse.move(300, 450);
  await device.page.mouse.wheel(0, 400);
  const wheeled = await pageState(device);
  ctx.check(wheeled.top === 0, `the wheel does not move the window: ${JSON.stringify(wheeled)}`);

  const scripted = await device.page.evaluate((slide) => {
    window.scrollTo(0, slide);
    window.scrollBy(0, 200);
    document.querySelector('[data-cv-test-overflow]').scrollIntoView({ block: 'end' });
    document.querySelector('[data-cv-chat] textarea[aria-label="Message"]').focus();
    return {
      page: document.scrollingElement.scrollTop,
      shell: document.querySelector('[data-cv-app-shell]').scrollTop,
      body: document.body.scrollTop,
    };
  }, SLIDE_PX);
  ctx.check(scripted.page === 0 && scripted.shell === 0 && scripted.body === 0, `scrollTo, scrollBy, scrollIntoView and focus leave the page, the shell and the body at 0: ${JSON.stringify(scripted)}`);

  const style = await device.page.evaluate(() => {
    const css = (el) => getComputedStyle(el);
    return {
      html: [css(document.documentElement).overflowY, css(document.documentElement).overscrollBehaviorY],
      body: [css(document.body).overflowY, css(document.body).overscrollBehaviorY],
      shell: css(document.querySelector('[data-cv-app-shell]')).overflowY,
    };
  });
  ctx.checkEqual(style, { html: ['hidden', 'none'], body: ['hidden', 'none'], shell: 'clip' }, 'the window does not scroll or rubber-band by wheel, and the shell is a clip box');
  await ctx.shot(device, 'window-never-slides');
}
