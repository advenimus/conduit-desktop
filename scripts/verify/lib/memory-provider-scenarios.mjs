// Memory (spec Part 3) in Codex chats and scheduled runs, on the provider stand-ins. The agent's memory
// calls are real MCP calls with the session token the app gave the chat's own provider process.

import { chatAgent, chatRecordings, firstLoad, MEMORY_TEXT, memoryView, newChat, savedEvents, setUp } from './memory-scenarios.mjs';
import { launchScheduledDevice } from './scheduled-flows.mjs';
import { dueInTwoHours, setup, waitForRuns } from './scheduled-run-scenarios.mjs';
import { mainNow, sleepGap } from './trust-flows.mjs';
import { launchHost, startScenarioRelay } from './pairing-flows.mjs';
import { openSession, pairPhone } from './pairing-chat-scenarios.mjs';

const CODEX_TEXT = 'I use tabs, not spaces';
const RUN_TEXT = 'I want patch reports as a short list';
const MINUTE = 60_000;
const CHAT_LIST = '[data-cv-chat-list]';

const turnTexts = (standIns) =>
  standIns.codex.state().log.filter((e) => e.kind === 'client' && e.method === 'turn/start').map((e) => e.params.input.map((i) => i.text).join(''));

/**
 * A Codex chat loads a memory a Claude chat saved, ahead of everything else in its first message, and
 * its own agent saves one with the same tools and the same note; a later Claude chat loads both.
 */
export async function codexSharesMemory(ctx) {
  const { standIns, device } = await setUp(ctx, 'memcx', 2, 'verify-memory-password-cx', ['stream-reply']);
  await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const claudeAgent = await chatAgent(ctx, device, standIns);
  const saved = await claudeAgent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  ctx.checkEqual(saved.status, 'saved', 'the Claude chat saved a memory');
  ctx.step('a Claude chat saved a memory');

  const codexChat = await newChat(ctx, device, 'Hello from Codex.', { provider: 'codex' });
  ctx.checkEqual(await firstLoad(ctx, device, codexChat), { type: 'memories_loaded', count: 1, locked: 0, unreadable: 0 }, 'the Codex chat got the memory with its first message');
  ctx.check((await memoryView(device)).loaded?.includes('1 memory loaded'), 'the Codex chat shows "1 memory loaded" above its first message');
  const [first] = turnTexts(standIns);
  ctx.check(first.startsWith('Context from Conduit: memories') && first.includes(`- "${MEMORY_TEXT}" (id ${saved.id}, about the user)`), `Codex got the memory block first: ${first.slice(0, 160)}`);
  ctx.check(first.endsWith('\n\nHello from Codex.'), "the block is followed by the user's own words");
  await ctx.shot(device, 'memory-loaded-in-codex-chat');
  ctx.step('a Codex chat loaded the memory a Claude chat saved');

  const codexAgent = await chatAgent(ctx, device, standIns, 'codex');
  const codexSaved = await codexAgent.callTool('memory_save', { text: CODEX_TEXT, about: 'you' });
  ctx.checkEqual(codexSaved.status, 'saved', 'the Codex agent saved a memory');
  await ctx.ui.waitFor(async () => (await memoryView(device)).notes.length === 1, { label: 'the Memory saved note in the Codex chat' });
  const [note] = (await memoryView(device)).notes;
  ctx.checkEqual(note.action, 'saved', 'the Codex chat shows a note for the save');
  for (const part of ['Memory saved', CODEX_TEXT]) ctx.check(note.text.includes(part), `the note shows "${part}": ${note.text}`);
  ctx.check(note.undo, 'the note offers Undo');
  const listed = (await codexAgent.callTool('memory_list', {})).memories.find((m) => m.id === codexSaved.id);
  ctx.checkEqual(listed?.saved_by, { kind: 'agent', name: 'Codex' }, 'the memory names Codex as who saved it');
  ctx.step('the Codex agent saved a memory with a note and Undo');

  const later = await newChat(ctx, device, 'Hi.', { provider: 'claude' });
  ctx.checkEqual((await firstLoad(ctx, device, later))?.count, 2, 'a later Claude chat loads both memories');
  ctx.checkEqual([standIns.claude.state().diverged, standIns.codex.state().diverged], [null, null], 'both providers matched their recordings');
  ctx.step('a later Claude chat loaded the memory the Codex chat saved');
}

/**
 * A scheduled run loads the memories there are when it starts, and what its agent saves shows as a note
 * in the run's own chat.
 */
export async function scheduledRunLoadsMemory(ctx) {
  const standIns = ctx.providerStandIns({ claude: chatRecordings(2), claudeExposeMcpConfig: true });
  const device = await launchScheduledDevice(ctx, 'memsr', standIns, { password: 'verify-memory-password-sr' });
  await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const saved = await (await chatAgent(ctx, device, standIns)).callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  ctx.checkEqual(saved.status, 'saved', 'a chat saved a memory before the schedule was made');
  const when = await dueInTwoHours(device);
  const { scheduled } = await ctx.ui.invoke(device, 'scheduled_create', setup(when, { approvalMode: 'full_auto' }));
  ctx.step('a memory was saved, then a scheduled chat was made');

  await sleepGap(device, Math.max(0, when.due - (await mainNow(device))) + MINUTE);
  const [run] = await waitForRuns(ctx, device, 1, 'the run started');
  ctx.checkEqual(run.scheduleId, scheduled.id, 'the run belongs to the scheduled chat');
  const events = await ctx.ui.waitFor(async () => {
    const e = await savedEvents(ctx, device, run.chatId);
    return e.some((x) => x.type === 'turn_ended') ? e : null;
  }, { label: 'the run replied' });
  ctx.checkEqual(events.find((e) => e.type === 'memories_loaded'), { type: 'memories_loaded', count: 1, locked: 0, unreadable: 0 }, 'the run loaded the memory when it started');
  const order = events.filter((e) => e.type === 'memories_loaded' || e.type === 'scheduled_run' || e.type === 'user_message').map((e) => e.type);
  ctx.check(order.indexOf('memories_loaded') < order.indexOf('user_message'), `the memories line comes before the run's first message: ${order.join(', ')}`);
  ctx.step('the run loaded the memory at its start');

  await ctx.ui.clickSelector(device, `${CHAT_LIST} [data-cv-chat-row="${run.chatId}"]`);
  await ctx.ui.waitFor(async () => (await memoryView(device)).loaded?.includes('1 memory loaded'), { label: "the run's memories line" });
  const runAgent = await chatAgent(ctx, device, standIns);
  ctx.checkEqual((await runAgent.callTool('memory_save', { text: RUN_TEXT, about: 'you' })).status, 'saved', "the run's agent saved a memory");
  await ctx.ui.waitFor(async () => (await memoryView(device)).notes.length === 1, { label: "the Memory saved note in the run's chat" });
  const [note] = (await memoryView(device)).notes;
  for (const part of ['Memory saved', RUN_TEXT]) ctx.check(note.text.includes(part), `the note in the run's chat shows "${part}": ${note.text}`);
  ctx.check(note.undo, 'the note offers Undo');
  await ctx.shot(device, 'memory-saved-in-scheduled-run');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step("the run's agent saved a memory and the run's chat shows its note");
}

/**
 * A chat the phone starts over its link loads the memories there are, ahead of the phone's message, and
 * shows its memories line at the host. The phone's own reading of the chat carries the memory events,
 * which the phone skips (docs/MEMORY_CONTRACT.md section 8).
 */
export async function phoneChatLoadsMemory(ctx) {
  const relay = await startScenarioRelay(ctx);
  const user = await ctx.createUser('pro');
  const standIns = ctx.providerStandIns({ claude: chatRecordings(2), claudeExposeMcpConfig: true });
  const device = await launchHost(ctx, 'memph', relay, user, { env: standIns.env });
  await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const saved = await (await chatAgent(ctx, device, standIns)).callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  ctx.checkEqual(saved.status, 'saved', 'a chat at the host saved a memory');
  ctx.step('a chat at the host saved a memory');

  const session = await openSession(ctx, relay, user, await pairPhone(ctx, relay, user, device));
  const started = await session.request('chat.start', { provider: 'claude', approvalMode: 'full_auto', text: 'Hello from the phone.' });
  const chatId = started.result?.chatId;
  ctx.checkEqual(typeof chatId, 'string', 'the host started the chat the phone asked for');
  await ctx.waitFor(async () => (await savedEvents(ctx, device, chatId)).some((e) => e.type === 'turn_ended'), { timeoutMs: 30_000, label: 'the phone chat replied' });
  const events = await savedEvents(ctx, device, chatId);
  ctx.checkEqual(events.find((e) => e.type === 'memories_loaded'), { type: 'memories_loaded', count: 1, locked: 0, unreadable: 0 }, 'the chat the phone started loaded the memory');
  const order = events.filter((e) => e.type === 'memories_loaded' || e.type === 'user_message').map((e) => e.type);
  ctx.checkEqual(order, ['memories_loaded', 'user_message'], 'the memories line comes before the phone\'s message');
  ctx.step('a chat started from the phone loaded the memory before its first message');

  const read = await session.request('chat.read', { chatId });
  ctx.check(read.ok && read.result.events.some((e) => e.type === 'memories_loaded'), 'the phone reads the memories event with the rest of the chat (it skips the type it does not know)');
  ctx.check(read.result.events.some((e) => e.type === 'user_message' && e.text === 'Hello from the phone.'), "the phone's own message is in the chat it reads");
  await ctx.ui.clickSelector(device, `${CHAT_LIST} [data-cv-chat-row="${chatId}"]`);
  await ctx.ui.waitFor(async () => (await memoryView(device)).loaded?.includes('1 memory loaded'), { label: 'the phone chat opened at the host shows its memories line' });
  ctx.check((await memoryView(device)).loaded?.includes('1 memory loaded'), 'the host shows "1 memory loaded" in the chat the phone started');
  await ctx.shot(device, 'memory-loaded-in-phone-chat');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'both chats matched their recordings');
  ctx.step('the host shows the memories line for the chat the phone started');
}
