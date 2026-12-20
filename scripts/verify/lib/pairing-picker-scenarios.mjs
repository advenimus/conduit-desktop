// The phone's model, effort, approval mode and vault reach pickers (docs/REMOTE_LINK.md, Model, effort,
// mode and reach): the host offers the desktop's own choices and takes each change through the
// desktop's own checks. Chats run on the Codex stand-in.

import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone, phoneRecords, replyText, savedEvents } from './pairing-chat-scenarios.mjs';

const REPLY_MS = 30_000;
const CHANGE_MS = 10_000;

const lastOf = (events, type) => events.filter((e) => e.type === type).at(-1);

export async function pickModelEffortModeAndReach(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ codex: ['resume-part1'], codexUserMcpServers: ['conduit'] });
  const device = await launchHost(ctx, 'pa44', relay, user, { env: standIns.env });
  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));

  const { newChat } = (await session.request('host.info')).result;
  const codex = newChat.models?.codex;
  ctx.checkEqual(codex?.rows.map((r) => r.value), [null, 'gpt-6-luna', 'gpt-6.1-sol'], 'New chat is offered Codex’s Default and its models, as the desktop offers them');
  ctx.checkEqual(codex?.effortOptions.find((o) => o.tag === 'Recommended')?.value, 'medium', 'the effort Codex runs at unless told is marked Recommended');
  const vault = newChat.vaults[0];
  ctx.step(`the host offers ${codex.rows.length} Codex models with ${codex.effortOptions.length} efforts, and ${vault.name} to reach`);

  const started = await session.request('chat.start', { provider: 'codex', model: 'gpt-6.1-sol', effort: 'high', approvalMode: 'ask_for_changes', reach: 'all', text: 'SAY first answer' });
  const chatId = started.result?.chatId;
  ctx.checkEqual(typeof chatId, 'string', 'the host started the chat on the picked model and effort');
  await ctx.waitFor(async () => (await savedEvents(ctx, device, chatId)).some((e) => e.type === 'turn_ended'), { timeoutMs: REPLY_MS, label: 'the first reply ends' });
  const first = await savedEvents(ctx, device, chatId);
  ctx.checkEqual(replyText(first), 'first answer', 'the first message got its reply');
  ctx.checkEqual([lastOf(first, 'conversation')?.model, lastOf(first, 'conversation')?.effort], ['gpt-6.1-sol', 'high'], 'the chat runs on the model and effort the phone picked');

  const settings = (await session.request('chat.settings', { chatId })).result;
  ctx.checkEqual(settings?.button, { provider: 'Codex', model: 'gpt-6.1-sol', effort: 'High' }, 'the phone’s model button reads as the desktop’s');
  ctx.checkEqual([settings?.groups[0].rows.map((r) => r.value), settings?.groups[0].note], [['gpt-6-luna', 'gpt-6.1-sol'], null], 'a started Codex chat offers the models it can change to, as at the desktop');
  ctx.checkEqual([settings?.approvalMode, settings?.reach.kind, settings?.ended], ['ask_for_changes', 'all', false], 'the chat’s mode and reach are shown, and they can change');
  ctx.step('the phone reads the chat’s model, effort, mode and reach as the desktop’s message box shows them');

  const answers = {
    effort: await session.request('chat.set_effort', { chatId, effort: 'low' }),
    mode: await session.request('chat.set_approval_mode', { chatId, mode: 'full_auto' }),
    reach: await session.request('chat.set_reach', { chatId, reach: [vault.id] }),
    model: await session.request('chat.set_model', { chatId, model: 'gpt-6-luna' }),
  };
  ctx.checkEqual(
    Object.fromEntries(Object.entries(answers).map(([k, a]) => [k, a.ok ? 'changed' : a.error.message])),
    { effort: 'changed', mode: 'changed', reach: 'changed', model: 'changed' },
    'effort, mode, reach and the model of a Codex chat change',
  );
  await ctx.waitFor(async () => lastOf(await savedEvents(ctx, device, chatId), 'conversation')?.model === 'gpt-6-luna', { timeoutMs: CHANGE_MS, label: 'the changes are in the chat' });
  const after = await savedEvents(ctx, device, chatId);
  ctx.checkEqual(lastOf(after, 'effort')?.current, 'low', 'the chat runs at the effort the phone picked');
  ctx.checkEqual(lastOf(after, 'approval_mode')?.mode, 'full_auto', 'the chat runs in the mode the phone picked');
  ctx.checkEqual(lastOf(after, 'vault_reach')?.reach, { kind: 'chosen', vaults: [{ id: vault.id, name: vault.name }] }, 'the chat reaches only the vault the phone picked');
  ctx.checkEqual(lastOf(after, 'conversation')?.model, 'gpt-6-luna', 'the chat runs on the model the phone picked from its next message');
  ctx.checkEqual((await ctx.ui.invoke(device, 'chat_approval_mode_last')).mode, 'full_auto', 'the mode is remembered as the one used last, as from the desktop');
  const again = (await session.request('chat.settings', { chatId })).result;
  ctx.checkEqual([again?.effort?.value, again?.approvalMode, again?.reach.kind], ['low', 'full_auto', 'chosen'], 'the phone reads the changes back');

  const logged = (await phoneRecords(ctx, device)).map((r) => [r.tool, r.result]);
  for (const t of ['chat.settings', 'chat.set_effort', 'chat.set_approval_mode', 'chat.set_reach']) {
    ctx.checkEqual(logged.some(([tool, result]) => tool === t && result !== 'refused'), true, `${t} is in the action log under the phone`);
  }
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('the phone changed the chat’s effort, mode, reach and model through the desktop’s own checks');
}
