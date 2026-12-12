// Memory (spec Part 3) on the live app with the provider stand-ins. The agent's memory calls are real
// MCP calls made with the session token the app gave the chat's Claude stand-in, while its process
// waits for the next message, so they reach the socket as the chat's own agent.

import path from 'node:path';
import { openVaultHere, vaultAt, waitShared } from './scenario-helpers.mjs';
import { waitForEntry } from './sync-flows.mjs';
import { changeMasterPassword } from './settings-flows.mjs';
import { connectChatServer } from './mcp.mjs';
import { selectOption } from './ui-forms.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const MODE = `${CHAT} select[aria-label="Approval mode"]`;
const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const MEMORY_CHOICE = `${CHAT} [data-cv-chat-memory-choice]`;
const MEMORY_OFF_TAG = `${CHAT} [data-cv-chat-memory-off]`;
const HOME_TAB = '[data-tabbar] [data-cv-tab="__home__"]';
const HOME_MEMORY_ROW = '[data-cv-memory-row]';
export const MEMORY_TEXT = 'I like short answers';
const SYNC_PASSWORD = 'verify-memory-password-3';

/** One single-turn recording per chat a scenario starts: each new chat is a new Claude process. */
export const chatRecordings = (chats) => Array.from({ length: chats }, () => 'api-key-sign-in');

/** Sends a message in the chat on screen and waits for its turn to end (the recordings reply with no text). */
async function sendAndWait(ctx, device, text) {
  const sent = () => device.page.evaluate((chat) => document.querySelector(chat)?.querySelectorAll('[data-cv-chat-user]').length ?? 0, CHAT);
  const before = await sent();
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(async () => device.page.evaluate(({ chat, n }) => {
    const root = document.querySelector(chat);
    return root?.querySelectorAll('[data-cv-chat-user]').length > n && root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') === 'ready'
      && root.querySelector('[data-cv-chat-working]') === null;
  }, { chat: CHAT, n: before }), { label: `the turn of "${text}"` });
}

const PROVIDER_NAMES = { claude: 'Claude', codex: 'Codex' };

/** A new chat in Full auto (memory tools are Look, which asks in Ask mode), with its first message sent. A chat opens on the provider used last; `provider` picks one; `memoryOff` picks "Don't use memory". */
export async function newChat(ctx, device, text, { first = false, provider = null, memoryOff = false } = {}) {
  if (first) {
    await ctx.ui.clickSelector(device, CHAT_TAB);
  } else {
    await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
    if (provider === null) await ctx.ui.waitForText(device, 'Chat with Claude');
  }
  if (provider !== null) {
    await ctx.ui.clickText(device, PROVIDER_NAMES[provider], { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(device, `Chat with ${PROVIDER_NAMES[provider]}`);
  }
  await selectOption(device, MODE, 'full_auto');
  if (memoryOff) await ctx.ui.clickSelector(device, MEMORY_CHOICE);
  await sendAndWait(ctx, device, text);
  const [latest] = (await ctx.ui.invoke(device, 'chat_list')).chats;
  return latest.chatId;
}

/** The newest chat's own agent: an MCP client on the tool server the app gave its stand-in. */
export function chatAgent(ctx, device, standIns, provider = 'claude') {
  const entries = standIns[provider].state().log.filter((l) => (provider === 'claude' ? l.kind === 'init' : l.method === 'thread/start') && l.mcpServersWithEnv);
  const server = Object.values(entries.at(-1)?.mcpServersWithEnv ?? {}).find((s) => s?.env?.CONDUIT_AGENT_TOKEN);
  ctx.check(Boolean(server?.env?.CONDUIT_AGENT_TOKEN), "the stand-in kept the chat's own tool server config with its session token");
  return connectChatServer(device, server);
}

/** What the chat on screen shows about memory: the loaded line and each note with its state. */
export function memoryView(device) {
  return device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    return {
      loaded: root?.querySelector('[data-cv-chat-memories]')?.textContent ?? null,
      notes: [...(root?.querySelectorAll('[data-cv-chat-memory]') ?? [])].map((el) => ({
        action: el.getAttribute('data-cv-chat-memory'),
        text: el.textContent,
        undo: [...el.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Undo'),
      })),
    };
  }, CHAT);
}

export async function savedEvents(ctx, device, chatId) {
  return (await ctx.ui.invoke(device, 'chat_saved_read', { chatId })).chat?.events ?? [];
}

export async function firstLoad(ctx, device, chatId) {
  return (await savedEvents(ctx, device, chatId)).find((e) => e.type === 'memories_loaded') ?? null;
}

async function noteOf(ctx, device, chatId, action) {
  return (await savedEvents(ctx, device, chatId)).find((e) => e.type === 'memory_changed' && e.change.action === action) ?? null;
}

function entryNames(ctx, device) {
  return ctx.ui.invoke(device, 'entry_list', {}).then((entries) => entries.map((e) => e.name));
}

export async function setUp(ctx, id, chats, password, codex = null) {
  const standIns = ctx.providerStandIns({ claude: chatRecordings(chats), claudeExposeMcpConfig: true, ...(codex ? { codex, codexExposeMcpConfig: true } : {}) });
  const device = await ctx.launchDevice(id, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, id), password);
  return { standIns, device };
}

/**
 * The agent saves a memory: the chat shows "Memory saved" with the text, the vault and Undo. A new
 * chat gets it ("1 memory loaded"). Undo on the note removes it, and the next chat loads none.
 */
export async function saveLoadUndo(ctx) {
  const { standIns, device } = await setUp(ctx, 'mem1', 3, 'verify-memory-password-1');
  const first = await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  const saved = await agent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  ctx.checkEqual([saved.about, saved.status], ['you', 'saved'], 'the agent saved the memory in the open personal vault');
  await ctx.ui.waitFor(async () => (await memoryView(device)).notes.length === 1, { label: 'the Memory saved note' });
  const [note] = (await memoryView(device)).notes;
  ctx.checkEqual(note.action, 'saved', 'the chat shows a note for the save');
  for (const part of ['Memory saved', MEMORY_TEXT, saved.vault.name]) ctx.check(note.text.includes(part), `the note shows "${part}": ${note.text}`);
  ctx.check(note.undo, 'the note offers Undo');
  ctx.checkEqual(await entryNames(ctx, device), [], "the memory is in none of the window's entry lists");
  await ctx.shot(device, 'memory-saved-note');
  ctx.step('the agent saved a memory; the chat shows "Memory saved" with the text, the vault and Undo');

  const second = await newChat(ctx, device, 'Hi.');
  ctx.check((await memoryView(device)).loaded?.includes('1 memory loaded'), 'the new chat shows "1 memory loaded" above its first message');
  ctx.checkEqual(await firstLoad(ctx, device, second), { type: 'memories_loaded', count: 1, locked: 0, unreadable: 0 }, 'the new chat got the memory with its first message');
  await ctx.shot(device, 'memory-loaded-line');
  ctx.step('a new chat loaded the memory');

  const savedNote = await noteOf(ctx, device, first, 'saved');
  await ctx.ui.invoke(device, 'memory_undo', { chatId: first, noteId: savedNote.id });
  const third = await newChat(ctx, device, 'Hello again.');
  ctx.checkEqual(await firstLoad(ctx, device, third), null, 'after Undo the next chat loads no memory');
  ctx.checkEqual((await memoryView(device)).loaded, null, 'and shows no memories line');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('Undo removed the memory; the next chat loaded none');
}

/** "Forget that": the agent forgets the memory with a "Memory forgotten" note; Undo brings it back for the next chat. */
export async function forgetAndUndo(ctx) {
  const { standIns, device } = await setUp(ctx, 'mem2', 2, 'verify-memory-password-2');
  const first = await newChat(ctx, device, 'Remember that I like short answers, then forget it.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  const saved = await agent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  const forgot = await agent.callTool('memory_forget', { ids: [saved.id] });
  ctx.checkEqual(forgot.forgotten.map((f) => f.id), [saved.id], 'the agent forgot the memory');
  ctx.checkEqual((await agent.callTool('memory_list', {})).memories, [], 'memory_list no longer lists it');
  await ctx.ui.waitFor(async () => (await memoryView(device)).notes.length === 2, { label: 'the Memory forgotten note' });
  const note = (await memoryView(device)).notes[1];
  ctx.checkEqual(note.action, 'forgotten', 'the chat shows a note for the forget');
  for (const part of ['Memory forgotten', MEMORY_TEXT, saved.vault.name]) ctx.check(note.text.includes(part), `the note shows "${part}": ${note.text}`);
  ctx.check(note.undo, 'the note offers Undo');
  await ctx.shot(device, 'memory-forgotten-note');
  ctx.step('the agent forgot the memory; the chat shows "Memory forgotten" with the text, the vault and Undo');

  await ctx.ui.invoke(device, 'memory_undo', { chatId: first, noteId: (await noteOf(ctx, device, first, 'forgotten')).id });
  await ctx.ui.waitFor(async () => (await memoryView(device)).notes[1]?.text.includes('Undone'), { label: 'the note marked undone' });
  const second = await newChat(ctx, device, 'Hi.');
  ctx.checkEqual((await firstLoad(ctx, device, second))?.count, 1, 'after Undo of the forget the next chat loads the memory again');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('Undo of the forget brought the memory back for the next chat');
}

/** A memory saved on one device reaches the second through sync: its chats load it, and its lists never show it. */
export async function reachesSecondDevice(ctx) {
  const onA = ctx.providerStandIns({ claude: chatRecordings(1), claudeExposeMcpConfig: true });
  const onB = ctx.providerStandIns({ claude: chatRecordings(1) });
  const user = await ctx.createUser('pro');
  const [a, b] = await Promise.all([ctx.launchDevice('mem3a', { env: onA.env }), ctx.launchDevice('mem3b', { env: onB.env })]);
  const who = await Promise.all([ctx.flows.signIn(a, user), ctx.flows.signIn(b, user)]);
  ctx.checkEqual(who.map((w) => w.tier), ['pro', 'pro'], 'both devices signed in on the Pro plan');
  const vault = vaultAt(ctx, 'mem3');
  await ctx.flows.createVault(a, vault, SYNC_PASSWORD);
  await openVaultHere(ctx, b, vault, SYNC_PASSWORD);

  await newChat(ctx, a, 'Remember that I like short answers.', { first: true });
  const agent = await chatAgent(ctx, a, onA);
  const saved = await agent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  ctx.checkEqual(saved.status, 'saved', 'the agent on A saved a memory');
  await waitShared(ctx, vault, (rows) => rows.some((r) => r.id === saved.id), 'A published the memory');
  // Sync keeps the order of A's changes, so an entry saved after the memory shows on B only once the memory is there.
  const after = await ctx.flows.addEntry(a, { name: 'after the memory', host: '10.9.0.1', port: 22 });
  await waitForEntry(b, after.id, (e) => e !== null, { timeoutMs: 60_000, label: 'the entry saved after the memory' });
  ctx.step('A saved a memory and an entry after it; both reached B');

  const chatId = await newChat(ctx, b, 'Hi.', { first: true });
  ctx.checkEqual((await firstLoad(ctx, b, chatId))?.count, 1, 'a chat on B got the memory with its first message');
  ctx.check((await memoryView(b)).loaded?.includes('1 memory loaded'), 'B shows "1 memory loaded" above the first message');
  ctx.checkEqual((await entryNames(ctx, b)).filter((n) => n === 'Memory'), [], "B's entry lists leave the memory out");
  await ctx.shot(b, 'memory-on-second-device');
  ctx.checkEqual([onA.claude.state().diverged, onB.claude.state().diverged], [null, null], 'both devices matched their recordings');
  ctx.step('the memory reached B through sync: a chat there loaded it, and none of its lists shows it');
}

/** A memory saved before a master password change still loads after it: its text was sealed again with the new key. */
export async function survivesPasswordChange(ctx) {
  const password = 'verify-memory-password-4';
  const { standIns, device } = await setUp(ctx, 'mem4', 2, password);
  await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  ctx.checkEqual((await agent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' })).status, 'saved', 'the agent saved a memory');

  const changed = await changeMasterPassword(device, password, 'verify-memory-password-4b');
  ctx.checkEqual(changed, { ok: true }, 'the master password changed');
  ctx.step('the master password changed with a memory in the vault');

  const chatId = await newChat(ctx, device, 'Hi.');
  ctx.checkEqual((await firstLoad(ctx, device, chatId))?.count, 1, 'a chat after the change loads the memory: it still opens');
  ctx.check((await memoryView(device)).loaded?.includes('1 memory loaded'), 'and shows "1 memory loaded"');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('a new chat loaded the memory after the password change');
}

/**
 * A chat started with "Don't use memory" loads none and shows the "Memory off" tag; the agent's attempt
 * to remember is refused; the next normal chat still loads the memory.
 */
export async function memoryOffChat(ctx) {
  const { standIns, device } = await setUp(ctx, 'memoff', 3, 'verify-memory-password-5');
  await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const saver = await chatAgent(ctx, device, standIns);
  ctx.checkEqual((await saver.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' })).status, 'saved', 'a normal chat saved a memory');
  ctx.step('a normal chat saved a memory');

  const quiet = await newChat(ctx, device, 'Hi.', { memoryOff: true });
  ctx.checkEqual(await firstLoad(ctx, device, quiet), null, 'the chat started with "Don\'t use memory" loaded no memory');
  ctx.checkEqual((await memoryView(device)).loaded, null, 'and shows no memories line');
  const tag = await device.page.evaluate((selector) => document.querySelector(selector)?.textContent ?? null, MEMORY_OFF_TAG);
  ctx.check(tag?.includes('Memory off'), `the header shows the "Memory off" tag: ${tag}`);
  ctx.check((await savedEvents(ctx, device, quiet)).some((e) => e.type === 'memory_off'), 'the choice is saved with the chat');
  await ctx.shot(device, 'memory-off-tag');
  ctx.step('the chat with memory off loaded none and shows its tag');

  const quietAgent = await chatAgent(ctx, device, standIns);
  for (const [tool, args] of [['memory_save', { text: 'I like long answers', about: 'you' }], ['memory_list', {}], ['memory_forget', { ids: ['none'] }]]) {
    const refused = await quietAgent.callToolRaw(tool, args);
    ctx.check(refused.isError && refused.text.includes('Memory is off in this chat.'), `${tool} is refused with "Memory is off in this chat.": ${refused.text}`);
  }
  ctx.checkEqual((await memoryView(device)).notes, [], 'a refused attempt left no note in the chat');
  ctx.step('every memory tool was refused in the chat with memory off');

  const normal = await newChat(ctx, device, 'Hello again.');
  ctx.checkEqual((await firstLoad(ctx, device, normal))?.count, 1, 'the next normal chat still loads the memory');
  const tagAfter = await device.page.evaluate((selector) => document.querySelector(selector), MEMORY_OFF_TAG);
  ctx.checkEqual(tagAfter, null, 'and shows no Memory off tag');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('the next normal chat loaded the memory');
}

/** A chat started over IPC as New chat does, reaching only `vaultIds`, with its first message's turn ended. */
export async function chatReaching(ctx, device, vaultIds, text) {
  const { chatId } = await ctx.ui.invoke(device, 'chat_start', { provider: 'claude', approvalMode: 'full_auto', reach: vaultIds });
  await ctx.ui.invoke(device, 'chat_send', { chatId, text });
  await ctx.ui.waitFor(async () => (await savedEvents(ctx, device, chatId)).some((e) => e.type === 'turn_ended'), { label: `the first turn of the chat reaching ${vaultIds.length} vault(s)` });
  return chatId;
}

export const texts = (listed) => listed.memories.map((m) => m.text).sort();

/**
 * Two personal vaults, Home (the memory home: it opens at start) and Work. A memory about Home is not
 * loaded in a chat limited to Work; the "about you" memory loads in a chat limited to either. With
 * Home locked, a new chat shows the locked vaults line and still starts.
 */
export async function severalVaults(ctx) {
  const password = 'verify-memory-password-6';
  const standIns = ctx.providerStandIns({ claude: chatRecordings(4), claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice('mem6', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  const dir = path.dirname(vaultAt(ctx, 'mem6'));
  const [homeFile, workFile] = [path.join(dir, 'Home.conduit'), path.join(dir, 'Work.conduit')];
  await ctx.flows.createVault(device, homeFile, password);
  await ctx.ui.invoke(device, 'vault_create', { filePath: workFile, masterPassword: password });
  await ctx.ui.invoke(device, 'startup_vault_set', { kind: 'personal', path: homeFile });
  const open = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults;
  const idOf = (file) => open.find((v) => v.path === file)?.id;
  const [home, work] = [idOf(homeFile), idOf(workFile)];
  ctx.check(Boolean(home && work), `both personal vaults are open: ${JSON.stringify(open.map((v) => v.displayName))}`);
  ctx.step('two personal vaults are open; Home opens at start, so it is the memory home');

  await newChat(ctx, device, 'Remember these.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  const aboutYou = await agent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  const aboutHome = await agent.callTool('memory_save', { text: 'My home lab runs Proxmox', about: 'vault', vault: home });
  const aboutWork = await agent.callTool('memory_save', { text: 'Deploys go out on Fridays', about: 'vault', vault: work });
  ctx.checkEqual([aboutYou.vault.id, aboutHome.vault.id, aboutWork.vault.id], [home, home, work], 'each memory landed in its own vault, the "about you" one in the memory home');
  const unnamed = await agent.callToolRaw('memory_save', { text: 'Use tabs', about: 'vault' });
  const listed = String(unnamed.data?.error ?? '');
  ctx.check(unnamed.data?.code === 'VAULT_REQUIRED' && listed.includes(`"Home" (id ${home})`) && listed.includes(`"Work" (id ${work})`), `a save about a vault that names none is refused with both vaults listed: ${unnamed.text}`);
  ctx.step('the agent saved one memory about the user, one about each vault; naming no vault was refused');

  const onlyWork = await chatReaching(ctx, device, [work], 'Hi from Work.');
  ctx.checkEqual(await firstLoad(ctx, device, onlyWork), { type: 'memories_loaded', count: 2, locked: 0, unreadable: 0 }, 'a chat limited to Work loaded two memories');
  ctx.checkEqual(texts(await (await chatAgent(ctx, device, standIns)).callTool('memory_list', {})), ['Deploys go out on Fridays', MEMORY_TEXT].sort(), 'it has the Work memory and the "about you" one, never the memory about Home');

  const onlyHome = await chatReaching(ctx, device, [home], 'Hi from Home.');
  ctx.checkEqual((await firstLoad(ctx, device, onlyHome))?.count, 2, 'a chat limited to Home loaded two memories');
  ctx.checkEqual(texts(await (await chatAgent(ctx, device, standIns)).callTool('memory_list', {})), ['My home lab runs Proxmox', MEMORY_TEXT].sort(), 'it has the Home memories, the "about you" one among them, never the Work memory');
  ctx.step('a chat limited to one vault loads that vault\'s memories plus the "about you" memory, and never the other vault\'s');

  await ctx.ui.invoke(device, 'vault_lock_one', { vaultId: home });
  const afterLock = await newChat(ctx, device, 'Hi after the lock.');
  ctx.checkEqual(await firstLoad(ctx, device, afterLock), { type: 'memories_loaded', count: 1, locked: 1, unreadable: 0 }, 'with Home locked a new chat loads the Work memory and counts Home as locked');
  const line = (await memoryView(device)).loaded ?? '';
  ctx.check(line.includes("Memories from 1 locked vault aren't loaded"), `the chat shows the locked vaults line: ${line}`);
  await ctx.shot(device, 'memory-locked-vault-line');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('with the memory home locked, a new chat started and showed "Memories from 1 locked vault aren\'t loaded"');
}

/** What Home's "Agent learnings" card shows of memory: each memory row's text and whether it offers Undo. */
function homeMemoryRows(device) {
  return device.page.evaluate((row) => [...document.querySelectorAll(row)].map((el) => ({
    text: el.textContent,
    undo: [...el.querySelectorAll('button')].some((b) => b.textContent?.trim() === 'Undo'),
  })), HOME_MEMORY_ROW);
}

/**
 * A memory the agent saved shows on Home's "Agent learnings" card with its text, agent and Undo. Undo
 * there removes the row and the memory, and the next chat does not load it.
 */
export async function homeCard(ctx) {
  const { standIns, device } = await setUp(ctx, 'mem5', 2, 'verify-memory-password-5');
  await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  const saved = await agent.callTool('memory_save', { text: MEMORY_TEXT, about: 'you' });
  ctx.checkEqual(saved.status, 'saved', 'the agent saved a memory');
  await ctx.flows.addEntry(device, { name: 'web-01', host: '10.9.0.1', port: 22 });

  await ctx.ui.clickSelector(device, HOME_TAB);
  await ctx.ui.waitFor(async () => (await homeMemoryRows(device)).length === 1, { label: 'the memory on the Agent learnings card' });
  const [row] = await homeMemoryRows(device);
  for (const part of [MEMORY_TEXT, 'Claude']) ctx.check(row.text.includes(part), `the row shows "${part}": ${row.text}`);
  ctx.check(row.undo, 'the row offers Undo');
  ctx.checkEqual(await entryNames(ctx, device), ['web-01'], "the memory is in none of the window's entry lists");
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:theme-change', { theme: 'dark' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.documentElement.classList.contains('dark')), { label: 'the dark theme' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.getAnimations().length === 0), { label: 'the theme change settled' });
  await ctx.shot(device, 'memory-home-card');
  ctx.step('the memory the agent saved shows on Home with its text, agent and Undo');

  await ctx.ui.clickText(device, 'Undo', { exact: true, selector: `${HOME_MEMORY_ROW} button` });
  await ctx.ui.waitFor(async () => (await homeMemoryRows(device)).length === 0, { label: 'the row gone from Home' });
  ctx.checkEqual((await agent.callTool('memory_list', {})).memories, [], 'Undo from Home removed the memory from the vault');
  ctx.step('Undo on Home removed the row and the memory');

  await ctx.ui.clickSelector(device, CHAT_TAB);
  const chatId = await newChat(ctx, device, 'Hi.');
  ctx.checkEqual(await firstLoad(ctx, device, chatId), null, 'the next chat loads no memory');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('the next chat loaded no memory');
}

/** A memory of exactly 299 characters, so that 14 of them are over the 4,000-character load cap and 13 are not. */
const longMemory = (n) => `Note ${String(n).padStart(2, '0')}: `.padEnd(299, 'y');

/**
 * A vault holds 14 memories of 299 characters: a new chat loads 13 and shows a line for the one left
 * out, and memory_list marks it. The agent merges two memories with memory_tidy, which shows one
 * "Memories tidied" note with one Undo; the next chat loads every memory. Undo brings both back, and
 * the next chat leaves one out again.
 */
export async function loadCapAndTidy(ctx) {
  const { standIns, device } = await setUp(ctx, 'mem7', 6, 'verify-memory-password-7');
  const saved = [];
  // An agent may save five memories in a burst, so three chats take turns.
  for (const [chat, from, to] of [[0, 0, 5], [1, 5, 10], [2, 10, 14]]) {
    await newChat(ctx, device, 'Remember these.', { first: chat === 0 });
    const saver = await chatAgent(ctx, device, standIns);
    for (let n = from; n < to; n++) saved.push(await saver.callTool('memory_save', { text: longMemory(n), about: 'you' }));
  }
  ctx.checkEqual(saved.map((m) => m.status), Array(14).fill('saved'), 'the agent saved 14 memories of 299 characters');
  ctx.step('a vault holds 14 memories, 4,186 characters in all');

  const capped = await newChat(ctx, device, 'Hi.');
  ctx.checkEqual(await firstLoad(ctx, device, capped), { type: 'memories_loaded', count: 13, locked: 0, unreadable: 0, leftOut: 1 }, 'the chat loaded 13 memories and left one out');
  const line = (await memoryView(device)).loaded ?? '';
  ctx.check(line.includes('13 memories loaded') && line.includes("1 more memory wasn't loaded."), `the chat shows how many were left out: ${line}`);
  await ctx.shot(device, 'memory-left-out-line');
  const agent = await chatAgent(ctx, device, standIns);
  const listed = await agent.callTool('memory_list', {});
  ctx.checkEqual([listed.memories.length, listed.memories.filter((m) => !m.loaded).length, listed.memories.filter((m) => m.stale).length], [14, 1, 0], 'memory_list lists 14 memories, marks one as left out and none as stale');
  ctx.step('a chat over the cap loaded 13 memories and said one was left out; memory_list marks it');

  const tidied = await agent.callTool('memory_tidy', { merge: [{ ids: [saved[0].id, saved[1].id], text: 'Notes 00 and 01' }] });
  ctx.checkEqual([tidied.merged.map((m) => [m.id, m.absorbed]), tidied.dropped], [[[saved[0].id, [saved[1].id]]], []], 'the tidy merged the second memory into the first');
  await ctx.ui.waitFor(async () => (await memoryView(device)).notes.some((n) => n.action === 'tidied'), { label: 'the Memories tidied note' });
  const notes = (await memoryView(device)).notes.filter((n) => n.action === 'tidied');
  ctx.checkEqual(notes.length, 1, 'the chat shows one note for the whole tidy');
  for (const part of ['Memories tidied', 'Notes 00 and 01', longMemory(1)]) ctx.check(notes[0].text.includes(part), `the note shows "${part.slice(0, 20)}": ${notes[0].text.slice(0, 120)}`);
  ctx.check(notes[0].undo, 'the note offers one Undo');
  await ctx.shot(device, 'memory-tidied-note');
  ctx.step('the agent tidied; the chat shows one "Memories tidied" note with Undo');

  const tidy = await newChat(ctx, device, 'Hi after the tidy.');
  ctx.checkEqual(await firstLoad(ctx, device, tidy), { type: 'memories_loaded', count: 13, locked: 0, unreadable: 0 }, 'after the tidy a new chat loads all 13 memories and leaves none out');
  ctx.check(!((await memoryView(device)).loaded ?? '').includes("wasn't loaded"), 'and shows no left-out line');
  ctx.step('after the tidy the next chat loaded every memory');

  const tidiedNote = (await savedEvents(ctx, device, capped)).find((e) => e.type === 'memory_changed' && e.change.action === 'tidied');
  ctx.check(Boolean(tidiedNote), 'the tidy note is saved in the chat');
  await ctx.ui.invoke(device, 'memory_undo', { chatId: capped, noteId: tidiedNote.id });
  const back = await newChat(ctx, device, 'Hi after Undo.');
  ctx.checkEqual(await firstLoad(ctx, device, back), { type: 'memories_loaded', count: 13, locked: 0, unreadable: 0, leftOut: 1 }, 'after Undo the next chat is over the cap again');
  const restored = await (await chatAgent(ctx, device, standIns)).callTool('memory_list', {});
  ctx.checkEqual(restored.memories.map((m) => m.text).sort(), saved.map((_, n) => longMemory(n)).sort(), 'one Undo brought back every merged memory');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('one Undo brought both memories back; the next chat left one out again');
}
