// What a paired phone does to a chat beside sending to it (docs/REMOTE_LINK.md): the words the host
// writes for New chat and a chat's header, naming, pinning, archiving and searching chats, and
// Continue, each through the desktop's own functions. Chats run on the Codex stand-in.

import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone, phoneRecords, savedEvents } from './pairing-chat-scenarios.mjs';

const REPLY_MS = 30_000;
const CHANGE_MS = 10_000;

const listedRow = async (ctx, device, chatId) => (await ctx.ui.invoke(device, 'chat_list')).chats.find((c) => c.chatId === chatId);

/** Waits until the window's chat pane shows this status, and Continue or no Continue. */
function windowShows(ctx, device, expected, label) {
  return ctx.waitFor(async () => {
    const shown = await device.page.evaluate(() => ({
      status: document.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      offersContinue: document.querySelector('[data-cv-chat-continue]') !== null,
    }));
    return shown.status === expected.status && shown.offersContinue === expected.offersContinue;
  }, { timeoutMs: CHANGE_MS, label });
}

export async function chatActionsFromTheRemote(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ codex: ['resume-part1', 'resume-part2'], codexUserMcpServers: ['conduit'] });
  const device = await launchHost(ctx, 'pa45', relay, user, { env: standIns.env });
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));

  const { newChat } = (await session.request('host.info')).result;
  ctx.checkEqual(newChat.modes?.map((m) => m.label), ['Ask', 'Ask for changes', 'Full auto'], 'New chat is told the modes in the desktop’s words, each with its hint');
  ctx.checkEqual(newChat.examples, ['List my SSH hosts', 'Open a host and check its disk space', 'Find the login for my router'], 'New chat is told the start view’s examples');
  ctx.checkEqual([newChat.memory, Object.keys(newChat.blocked ?? {}).sort()], ['on', ['claude', 'codex']], 'New chat is told memory is on, and which provider cannot start yet');
  ctx.step('the host told New chat its modes, examples, memory and provider state');

  const started = await session.request('chat.start', { provider: 'codex', memoryOff: true, text: 'SAY first answer' });
  const chatId = started.result?.chatId;
  ctx.checkEqual(typeof chatId, 'string', 'the phone started a chat with memory off');
  await ctx.waitFor(async () => (await savedEvents(ctx, device, chatId)).some((e) => e.type === 'turn_ended'), { timeoutMs: REPLY_MS, label: 'the first reply ends' });
  ctx.checkEqual((await savedEvents(ctx, device, chatId)).some((e) => e.type === 'memory_off'), true, 'the chat was started with memory off, as the desktop pill starts one');
  const header = (await session.request('chat.settings', { chatId })).result;
  ctx.checkEqual(
    { status: header?.status, memory: header?.memory, title: header?.title, continuable: header?.continuable, paused: header?.paused },
    { status: 'ready', memory: 'off_chat', title: 'SAY first answer', continuable: false, paused: null },
    'the phone reads the chat’s header as the desktop shows it',
  );

  const renamed = await session.request('chat.mark', { chatId, name: 'Nightly backups', pinned: true });
  ctx.checkEqual(renamed.ok, true, 'the phone named and pinned the chat');
  const row = await listedRow(ctx, device, chatId);
  ctx.checkEqual([row?.title, row?.pinned], ['Nightly backups', true], 'the host’s chat list shows the name and the pin');
  const found = (await session.request('chats.search', { query: 'first answer' })).result?.hits ?? [];
  ctx.checkEqual(found.map((h) => h.chatId), [chatId], 'the phone’s search finds the chat by its words, as the desktop’s search does');
  ctx.step('the phone named, pinned and found the chat');

  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.clickSelector(device, `[data-cv-chat-row="${chatId}"]`);
  await windowShows(ctx, device, { status: 'ready', offersContinue: false }, 'the chat open in the window');
  const archived = await session.request('chat.mark', { chatId, archived: true });
  ctx.checkEqual(archived.ok, true, 'the phone archived the chat');
  await ctx.waitFor(async () => (await listedRow(ctx, device, chatId))?.archived === true, { timeoutMs: CHANGE_MS, label: 'the chat archived at the host' });
  const put = (await session.request('chat.settings', { chatId })).result;
  ctx.checkEqual([put?.status, put?.continuable], ['ended', true], 'an archived chat no longer runs here and can carry on');

  await windowShows(ctx, device, { status: 'ended', offersContinue: true }, 'the window shows the chat ended');

  const continued = await session.request('chat.continue', { chatId });
  ctx.checkEqual(continued.ok, true, 'the phone continued the chat with no new message');
  await ctx.waitFor(async () => (await session.request('chat.settings', { chatId })).result?.status === 'ready', { timeoutMs: CHANGE_MS, label: 'the chat open again' });
  await windowShows(ctx, device, { status: 'ready', offersContinue: false }, 'the window shows the chat the phone continued as open');
  const again = await session.request('chat.continue', { chatId });
  ctx.checkEqual(again.ok ? 'continued' : again.error.message, 'This chat is already running here. Send it a message instead.', 'a chat already running is not continued twice');
  ctx.check(standIns.codex.state().log.some((e) => e.method === 'thread/resume'), 'Continue resumed the chat’s Codex thread');

  const logged = (await phoneRecords(ctx, device)).map((r) => [r.tool, r.result]);
  for (const t of ['chat.mark', 'chats.search', 'chat.continue']) {
    ctx.checkEqual(logged.some(([tool, result]) => tool === t && result !== 'refused'), true, `${t} is in the action log under the phone`);
  }
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('the phone archived the chat and carried it on, each request logged under the phone');
}
