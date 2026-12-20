// Plumbing of the scheduled suite: a chat device on the provider stand-ins whose main-process clock the
// harness moves (the trust suite's movable clock), and sending a message in its Chat tab. Only Date
// moves and timers never fire early, so a scheduler is driven by moving the clock and then making it
// check: sleepGap's 'resume', or the check the scheduler offers.

import { vaultAt } from './scenario-helpers.mjs';
import { launchTrustDevice } from './trust-flows.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;

/**
 * A stand-in chat device with a vault open and the Chat tab shown, its main clock `clockOffsetMs`
 * ahead of real time. Scheduled chats run on Pro and Team, so it is signed in to `user`, or to a new
 * Pro test user; `local: true` uses local mode instead. `ctx` must be the onProviderStandIns ctx.
 */
export async function launchScheduledDevice(ctx, name, standIns, { password, clockOffsetMs = 0, user, local = false }) {
  const device = await launchTrustDevice(ctx, name, { env: standIns.env, clockOffsetMs });
  if (local) await ctx.flows.enterLocalMode(device);
  else await ctx.flows.signIn(device, user ?? (await ctx.createUser('pro')));
  await ctx.flows.createVault(device, vaultAt(ctx, name), password);
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  return device;
}

/** The agent's replies shown in the open chat, and whether it is ready for the next message. */
export function chatReplies(device) {
  return device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    if (!root) return null;
    // The reply's own text: thinking rows show only a label, which is not part of the reply.
    const replyText = (el) => {
      const thinking = [...el.querySelectorAll('[data-cv-chat-thinking]')];
      for (const row of thinking) row.style.display = 'none';
      const text = el.innerText.trim();
      for (const row of thinking) row.style.display = '';
      return text;
    };
    return {
      agent: [...root.querySelectorAll('[data-cv-chat-agent]')].filter((el) => !el.closest('[data-cv-chat-hidden]')).map(replyText),
      status: root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
    };
  }, CHAT);
}

/** Sends a message in the open chat and waits until it shows `replies` replies and is ready again. */
export async function sendAndWait(ctx, device, text, replies) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(async () => {
    const s = await chatReplies(device);
    return s?.agent.length === replies && s.status === 'ready';
  }, { label: `reply ${replies} in the chat` });
  return chatReplies(device);
}
