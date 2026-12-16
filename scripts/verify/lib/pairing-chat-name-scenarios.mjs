// A chat a paired phone starts is named after its first message at the host, as a chat started on the
// desktop is: the host pushes `chats.changed` once the name is saved and the phone's next `chats.list`
// (and `chat.settings`) carries it. A name the phone gives while the name is being made is the user's
// own and wins. Chats run on the provider stand-ins, which answer the naming run themselves.

import fs from 'node:fs';
import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone, savedEvents } from './pairing-chat-scenarios.mjs';
import { standInTitle } from '../../provider-stand-ins/stand-in.mjs';

const REPLY_MS = 30_000;
const FIRST = 'SAY first answer about the nightly backups';
const SECOND = 'SAY second answer about the web servers';
const PHONE_NAME = 'Named on the phone';
const DROPPED = '[chats] the chat had a name of its own before the made one came; the made one is dropped';

const titleOf = (prompt) => prompt.replace(/[\s.,;:!?…]+$/, '') || prompt;
const namingRuns = (standIn) => standIn.state().log.filter((e) => e.kind === 'name');
const heldRuns = (standIn) => standIn.state().log.filter((e) => e.kind === 'name-held').length;

async function listedTitle(session, chatId) {
  return (await session.request('chats.list')).result?.chats.find((c) => c.chatId === chatId)?.title ?? null;
}

/** The index in `pushes` of the first message `match` accepts after index `from`; -1 when none yet. */
const indexAfter = (pushes, from, match) => pushes.findIndex((m, i) => i > from && match(m));

export async function phoneChatNamedAfterFirstMessage(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ codex: ['stream-reply'], claude: ['thinking-text'], codexHoldReply: true, holdName: true });
  const device = await launchHost(ctx, 'pa46', relay, user, { env: standIns.env, settings: { name_chats_automatically: true } });
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));

  // The reply is held too, so the phone watches its end come in and the list change it makes is told
  // before the name is let go: the next chats.changed can then only come from the name. A Codex chat's
  // start answers once its first reply ends, so the start is answered after the reply is let go.
  const starting = session.request('chat.start', { provider: 'codex', text: FIRST }, { timeoutMs: REPLY_MS * 2 });
  await ctx.waitFor(() => namingRuns(standIns.codex).length === 1 && heldRuns(standIns.codex) === 1, { timeoutMs: REPLY_MS, label: 'the naming run waiting at the host' });
  ctx.checkEqual(namingRuns(standIns.codex)[0].prompt, FIRST, 'the host named the chat from the first message as the phone sent it');
  const chatId = await ctx.waitFor(async () => (await ctx.ui.invoke(device, 'chat_list')).chats[0]?.chatId, { timeoutMs: REPLY_MS, label: 'the chat at the host' });
  const { result: page } = await session.request('chat.read', { chatId });
  await session.request('chat.watch', { chatId, from: page.total });
  standIns.codex.release();
  ctx.checkEqual((await starting).result?.chatId, chatId, 'the phone started the Codex chat');
  await ctx.waitFor(() => {
    const ended = session.pushes.findIndex((m) => m.t === 'chat.event' && m.chatId === chatId && m.event.type === 'turn_ended');
    return ended !== -1 && indexAfter(session.pushes, ended, (m) => m.t === 'chats.changed') !== -1;
  }, { timeoutMs: REPLY_MS, label: 'the reply ending on the phone, and the list change it made' });
  ctx.checkEqual(await listedTitle(session, chatId), titleOf(FIRST), 'until the name comes, the phone lists the chat by its first message');
  ctx.step('the phone started a chat; its reply ended while the host was still making its name');

  session.pushes.splice(0);
  standIns.codex.releaseName();
  await session.push((m) => m.t === 'chats.changed', { timeoutMs: REPLY_MS });
  ctx.checkEqual(await listedTitle(session, chatId), standInTitle(FIRST), 'after the chats.changed push, the phone’s chats.list carries the made name');
  ctx.checkEqual((await session.request('chat.settings', { chatId })).result?.title, standInTitle(FIRST), 'and the chat’s header on the phone names it the same');
  ctx.checkEqual((await ctx.ui.invoke(device, 'chat_list')).chats.find((c) => c.chatId === chatId)?.title, standInTitle(FIRST), 'the host’s own list shows the same name');
  ctx.step(`the host pushed chats.changed and the phone listed the chat as "${standInTitle(FIRST)}"`);

  // One Codex app-server serves every Codex chat and its recording holds one chat, so this one is Claude's.
  const second = await session.request('chat.start', { provider: 'claude', text: SECOND });
  const secondId = second.result?.chatId;
  await ctx.waitFor(() => heldRuns(standIns.claude) === 1, { timeoutMs: REPLY_MS, label: 'the second naming run waiting' });
  await ctx.waitFor(async () => (await savedEvents(ctx, device, secondId)).some((e) => e.type === 'turn_ended'), { timeoutMs: REPLY_MS, label: 'the second reply ends' });
  const renamed = await session.request('chat.mark', { chatId: secondId, name: PHONE_NAME });
  ctx.checkEqual(renamed.ok, true, 'the phone renamed the chat while its name was being made');
  standIns.claude.releaseName();
  await ctx.waitFor(() => fs.readFileSync(device.mainLog, 'utf8').includes(DROPPED), { timeoutMs: REPLY_MS, label: 'the made name dropped at the host' });
  ctx.checkEqual(await listedTitle(session, secondId), PHONE_NAME, 'the name the phone gave stays: it is the user’s own');
  await session.request('chat.mark', { chatId: secondId, name: '' });
  ctx.checkEqual(await listedTitle(session, secondId), titleOf(SECOND), 'cleared, the chat goes back to its first message: the made name was never kept');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected, naming runs included');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected, naming runs included');
  ctx.step('a rename from the phone during naming won over the made name');
}
