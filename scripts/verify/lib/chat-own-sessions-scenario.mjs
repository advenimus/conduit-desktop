// A session a chat's own agent opens (its MCP calls carry the chat's session token) is a sub-tab of the
// pinned Chat tab, never a pane tab. The Chat tab splits into the chat and its sessions, the Chats list
// nests a row for each under the chat, and a narrow tab shows one at a time. The calls are real MCP calls
// made with the token the app gave the Claude stand-in, while its process waits for the next message.

import { vaultAt } from './scenario-helpers.mjs';
import { connectChatServer } from './mcp.mjs';
import { selectOption } from './ui-forms.mjs';
import { sizeWindow } from './chat-list-resize-scenario.mjs';

const PASSWORD = 'verify-chat-own-sessions-password-1';
const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const MODE = `${CHAT} select[aria-label="Approval mode"]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const LAYOUT = '[data-cv-chat-layout]';
const CHATS_LIST = '[data-cv-shell-chats]';
const SIDE_BY_SIDE_MIN = 760;

const subtab = (id) => `[data-cv-chat-subtab="${id}"]`;
/** A shell's sub-tab holds its own button (the part that shows it) and a close button. */
const subtabButton = (id) => `${subtab(id)} > button:first-child`;

function openTab(device) {
  return device.page.evaluate(() => document.querySelector('[data-tabbar] [data-cv-tab][data-active]')?.getAttribute('data-cv-tab') ?? null);
}

function tabIds(device) {
  return device.page.evaluate(() => [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].map((el) => el.getAttribute('data-cv-tab')));
}

/** What the Chat tab shows: its layout and width, the sub-tabs and which one is shown, and what is on screen. */
function chatTabView(device) {
  return device.page.evaluate(({ layout, column, sessions }) => {
    const root = document.querySelector(layout);
    const drawn = (el) => !!el && el.getClientRects().length > 0 && el.getBoundingClientRect().width > 0;
    const box = root?.querySelector(sessions);
    return {
      layout: root?.getAttribute('data-cv-chat-layout') ?? null,
      width: root ? Math.round(root.getBoundingClientRect().width) : null,
      chatId: box?.getAttribute('data-cv-chat-sessions') ?? null,
      subtabs: [...(root?.querySelectorAll('[data-cv-chat-subtab]') ?? [])].map((el) => el.getAttribute('data-cv-chat-subtab')),
      activeSubtabs: [...(root?.querySelectorAll('[data-cv-chat-subtab][data-active]') ?? [])].map((el) => el.getAttribute('data-cv-chat-subtab')),
      chatShown: drawn(root?.querySelector(column)),
      drawnSessions: [...document.querySelectorAll('[data-cv-chat-session]')].filter(drawn).map((el) => el.getAttribute('data-cv-chat-session')),
    };
  }, { layout: LAYOUT, column: '[data-cv-chat-column]', sessions: '[data-cv-chat-sessions]' });
}

/** Where a session's row is: nested under its chat in the Chats list, in the Open sessions group, or in the Vaults pane. */
function rowPlaces(device, id) {
  return device.page.evaluate(({ chats, sessionId }) => {
    const has = (css) => document.querySelector(css) !== null;
    const row = `[data-cv-open-session="${sessionId}"]`;
    return {
      underChat: [...document.querySelectorAll(`${chats} [data-cv-chat-sessions-of]`)].filter((g) => g.querySelector(row)).map((g) => g.getAttribute('data-cv-chat-sessions-of')),
      inOpenSessions: has(`[data-cv-open-sessions] ${row}`),
      inVaults: has(`[data-cv-shell-vaults] ${row}`),
    };
  }, { chats: CHATS_LIST, sessionId: id });
}

async function waitForChatReply(ctx, device) {
  await ctx.ui.waitFor(async () => device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    return root?.querySelectorAll('[data-cv-chat-agent]').length === 1 && root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') === 'ready';
  }, CHAT), { label: 'the chat reply' });
}

/** An MCP client on the chat's own tool server, started from the config the stand-in kept (token included). */
function chatAgent(ctx, device, standIns) {
  const [init] = standIns.claude.state().log.filter((l) => l.kind === 'init');
  const server = init?.mcpServersWithEnv?.conduit;
  ctx.check(Boolean(server?.env?.CONDUIT_AGENT_TOKEN), 'the stand-in kept the chat\'s own tool server config with its session token');
  return connectChatServer(device, server);
}

async function shellOfChat(agent) {
  const { session_id: id } = await agent.callTool('local_shell_create', {});
  return id;
}

function waitForSubtab(ctx, device, id) {
  return ctx.ui.waitFor(async () => (await chatTabView(device)).subtabs.includes(id), { label: `a sub-tab for ${id}` });
}

export async function chatOpenedSessionsStayInChat(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'], claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice('ch43', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch43'), PASSWORD);
  await sizeWindow(ctx, device, 1440, 900);
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await ctx.ui.waitFor(async () => (await openTab(device)) === '__chat__', { label: 'the chat as the open tab' });
  await selectOption(device, MODE, 'full_auto');
  await ctx.ui.typeInto(device, MESSAGE_BOX, 'Remember the word APPLE. Reply ok.');
  await ctx.ui.clickSelector(device, SEND);
  await waitForChatReply(ctx, device);
  ctx.checkEqual((await chatTabView(device)).layout, 'chat', 'a chat with no sessions fills its tab');

  const agent = await chatAgent(ctx, device, standIns);
  const first = await shellOfChat(agent);
  await waitForSubtab(ctx, device, first);
  ctx.check(!(await tabIds(device)).includes(first), 'the chat\'s shell has no pane tab');
  ctx.checkEqual(await openTab(device), '__chat__', 'the Chat tab stays the open tab after its agent opened a shell');
  const one = await chatTabView(device);
  ctx.checkEqual([one.layout, one.activeSubtabs, one.drawnSessions], ['side-by-side', [first], [first]], 'the Chat tab split: the chat on the left, the shell\'s sub-tab shown with its session on the right');
  ctx.check(one.chatShown, 'the chat is still on screen beside the shell');
  ctx.check(one.width >= SIDE_BY_SIDE_MIN, `the tab is ${one.width}px wide, wide enough to sit side by side`);
  await ctx.ui.waitFor(async () => (await rowPlaces(device, first)).underChat.length === 1, { label: 'the shell nested under its chat in the Chats list' });
  ctx.checkEqual(await rowPlaces(device, first), { underChat: [one.chatId], inOpenSessions: false, inVaults: false }, 'the shell\'s row is under its chat, not in Open sessions or the Vaults pane');
  await ctx.shot(device, 'chat-own-shell-wide');

  const second = await shellOfChat(agent);
  await waitForSubtab(ctx, device, second);
  ctx.check(!(await tabIds(device)).includes(second), 'the second shell has no pane tab either');
  ctx.checkEqual(await openTab(device), '__chat__', 'the Chat tab is still the open tab after a second shell');
  const two = await chatTabView(device);
  ctx.checkEqual([two.subtabs, two.activeSubtabs], [[first, second], [first]], 'a second shell adds a second sub-tab while the first stays shown');
  await ctx.ui.waitFor(async () => (await rowPlaces(device, second)).underChat.length === 1, { label: 'the second shell nested under its chat' });
  await ctx.shot(device, 'chat-own-shells-list');

  await ctx.ui.clickSelector(device, `${CHATS_LIST} [data-cv-chat-sessions-of="${one.chatId}"] [data-cv-open-session="${second}"]`);
  await ctx.ui.waitFor(async () => (await chatTabView(device)).activeSubtabs[0] === second, { label: 'the second shell shown from its row in the Chats list' });
  ctx.checkEqual([(await chatTabView(device)).drawnSessions, await openTab(device)], [[second], '__chat__'], 'clicking a nested row shows that shell in the Chat tab, which stays open');

  // Narrow: the chat and a session take turns.
  await sizeWindow(ctx, device, 1100, 800);
  await ctx.ui.waitFor(async () => (await chatTabView(device)).layout === 'one-at-a-time', { label: 'the Chat tab narrow enough to show one at a time' });
  const narrow = await chatTabView(device);
  ctx.check(narrow.width < SIDE_BY_SIDE_MIN, `the narrow tab is ${narrow.width}px wide`);
  ctx.check(narrow.subtabs.includes('chat'), 'a narrow tab starts its strip with a Chat sub-tab');
  await ctx.ui.clickSelector(device, subtab('chat'));
  await ctx.ui.waitFor(async () => (await chatTabView(device)).chatShown, { label: 'the chat shown in the narrow tab' });
  ctx.checkEqual((await chatTabView(device)).drawnSessions, [], 'with the chat picked no session is drawn');
  await ctx.shot(device, 'chat-own-shells-narrow-chat');
  const third = await shellOfChat(agent);
  await waitForSubtab(ctx, device, third);
  const afterThird = await chatTabView(device);
  ctx.checkEqual([afterThird.chatShown, afterThird.drawnSessions, await openTab(device)], [true, [], '__chat__'], 'a shell the agent opens while the user reads the chat leaves the chat shown');

  await ctx.ui.clickSelector(device, subtabButton(second));
  await ctx.ui.waitFor(async () => (await chatTabView(device)).drawnSessions[0] === second, { label: 'the second shell shown in the narrow tab' });
  const picked = await chatTabView(device);
  ctx.checkEqual([picked.chatShown, picked.activeSubtabs], [false, [second]], 'picking a shell in a narrow tab shows it instead of the chat');
  await ctx.shot(device, 'chat-own-shells-narrow-session');

  // Narrower still: the Chats and Vaults panes fold into one rail.
  await sizeWindow(ctx, device, 1024, 700);
  if ((await device.page.$('[data-cv-shell-rail]')) !== null) {
    ctx.checkEqual((await chatTabView(device)).layout, 'one-at-a-time', 'the Chat tab still takes turns beside the single rail');
    await ctx.shot(device, 'chat-own-shells-rail');
  } else {
    ctx.step('the window at its smallest still shows the Chats and Vaults panes, so there is no single rail to photograph');
  }

  await sizeWindow(ctx, device, 1440, 900);
  await ctx.ui.waitFor(async () => (await chatTabView(device)).layout === 'side-by-side', { label: 'the Chat tab side by side again' });
  const wideAgain = await chatTabView(device);
  ctx.checkEqual([wideAgain.activeSubtabs, wideAgain.drawnSessions, wideAgain.chatShown], [[second], [second], true], 'widened again the chat and the shell the user picked sit side by side');

  await ctx.ui.clickSelector(device, `[data-cv-chat-pop-out="${second}"]`);
  await ctx.ui.waitFor(async () => (await tabIds(device)).includes(second), { label: 'the popped out shell as a pane tab' });
  ctx.checkEqual(await openTab(device), second, 'the popped out shell is the open tab');
  const popped = await chatTabView(device);
  ctx.check(!popped.subtabs.includes(second) && popped.subtabs.includes(first), 'the popped out shell left the Chat tab\'s sub-tabs and the others stayed');
  await ctx.ui.waitFor(async () => (await rowPlaces(device, second)).underChat.length === 1, { label: 'the popped out shell\'s row still under its chat' });
  ctx.checkEqual(await rowPlaces(device, second), { underChat: [one.chatId], inOpenSessions: false, inVaults: false }, 'a popped out shell keeps its row under the chat that opened it');
  await ctx.shot(device, 'chat-own-shell-popped-out');

  await ctx.ui.clickSelector(device, `[data-cv-back-to-chat="${second}"]`);
  await ctx.ui.waitFor(async () => !(await tabIds(device)).includes(second), { label: 'the shell gone from the pane tabs after Back to chat' });
  ctx.checkEqual(await openTab(device), '__chat__', 'Back to chat opens the Chat tab');
  const back = await chatTabView(device);
  ctx.checkEqual([back.subtabs.includes(second), back.activeSubtabs, back.drawnSessions], [true, [second], [second]], 'the shell is a sub-tab of its chat again, and the one shown');
  await ctx.shot(device, 'chat-own-shell-back-in-chat');

  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('a chat\'s agent opened three shells: sub-tabs of the Chat tab, rows under the chat, one at a time when narrow, Pop out made a pane tab and Back to chat put it back');
}
