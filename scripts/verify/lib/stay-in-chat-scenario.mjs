// A session an outside agent opens (no chat token) gets a tab and shows in the Outside agents group of the
// Chats list, never in the Vaults pane, and the window never moves the user: the chat stays the open tab.

import { vaultAt } from './scenario-helpers.mjs';

const PASSWORD = 'verify-stay-in-chat-password-1';
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const OPEN_SESSIONS = '[data-cv-shell-chats] [data-cv-open-sessions-group="outside"]';
const VAULTS_PANE_SESSIONS = '[data-cv-shell-vaults] [data-cv-open-session]';

function openTab(device) {
  return device.page.evaluate(() => document.querySelector('[data-tabbar] [data-cv-tab][data-active]')?.getAttribute('data-cv-tab') ?? null);
}

function tabIds(device) {
  return device.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((el) => el.getAttribute('data-cv-tab')));
}

export async function agentOpenedSessionStaysInChat(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await ctx.launchDevice('ch40', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch40'), PASSWORD);
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await ctx.ui.waitFor(async () => (await openTab(device)) === '__chat__', { label: 'the chat as the open tab' });

  const agent = await ctx.connectMcp(device);
  const { session_id: first } = await agent.callTool('local_shell_create', {});
  await ctx.ui.waitFor(async () => (await tabIds(device)).includes(first), { label: 'a tab for the shell the agent opened' });
  ctx.checkEqual(await openTab(device), '__chat__', 'the chat is still the open tab after an agent opened a shell');
  await ctx.ui.waitFor(async () => (await device.page.$(`${OPEN_SESSIONS} [data-cv-open-session="${first}"]`)) !== null, { label: 'the shell in the Outside agents group of the Chats list' });
  ctx.check((await device.page.$(VAULTS_PANE_SESSIONS)) === null, 'the Vaults pane lists no sessions');
  ctx.check((await device.page.$('[data-cv-chat]')) !== null, 'the chat is still on screen');
  await ctx.shot(device, 'agent-opened-shell-stays-in-chat');

  const { session_id: second } = await agent.callTool('local_shell_create', {});
  await ctx.ui.waitFor(async () => (await tabIds(device)).includes(second), { label: 'a tab for a second shell' });
  ctx.checkEqual(await openTab(device), '__chat__', 'the chat is still the open tab after a second shell');

  await ctx.ui.clickSelector(device, `[data-tabbar] [data-cv-tab="${second}"]`);
  await ctx.ui.waitFor(async () => (await openTab(device)) === second, { label: 'the tab the user clicked' });
  const { session_id: third } = await agent.callTool('local_shell_create', {});
  await ctx.ui.waitFor(async () => (await tabIds(device)).includes(third), { label: 'a tab for a third shell' });
  ctx.checkEqual(await openTab(device), second, 'a user on a session of their own stays there when an agent opens another');

  ctx.check((await device.page.$(VAULTS_PANE_SESSIONS)) === null, 'the Vaults pane still lists no sessions');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('outside agents opened three shells: each got a tab and a place in the Outside agents group, and the open tab never moved');
}
