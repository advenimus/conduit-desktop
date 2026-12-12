// A Teams user with no personal vault (spec M4.9) on the live app, the provider stand-ins and the
// local Appwrite: the agent's "about you" save is refused and the chat shows a card; Not now stops it
// for that chat; in another chat Create makes the vault "My memories" through the app's own new-vault
// flow, it becomes the memory home, the waiting save lands in it and a new chat loads it.

import path from 'node:path';
import { openTeamVaultInUi } from './team-flows.mjs';
import { createTeamVault } from './team.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { chatAgent, chatRecordings, firstLoad, memoryView, newChat } from './memory-scenarios.mjs';

const CARD = '[data-cv-chat] [data-cv-chat-memory-offer]';
const PASSWORD_INPUT = 'input[placeholder="Enter master password"]';
const CONFIRM_INPUT = 'input[placeholder="Confirm master password"]';
const SUBMIT = '[data-dialog-content] form button[type=submit]';
const PASSWORD = 'verify-memory-no-home-1';
const PREFERENCE = 'I like short answers';
const SAY_ONCE = "Tell the user once in this chat that you can't keep memories about them";

const cards = (device) =>
  device.page.evaluate((css) => [...document.querySelectorAll(css)].map((el) => ({
    state: el.getAttribute('data-cv-chat-memory-offer'),
    text: el.textContent,
    buttons: [...el.querySelectorAll('button')].map((b) => b.textContent?.trim()),
  })), CARD);

async function darkAndSettled(ctx, device) {
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:theme-change', { theme: 'dark' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.documentElement.classList.contains('dark')), { label: 'the dark theme' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.getAnimations().length === 0), { label: 'the theme change settled' });
}

/** The save dialog answers `filePath` and remembers where it was told to start. */
function stubSaveDialog(ctx, device, filePath) {
  return ctx.ui.mainEval(device, ({ dialog }, fp) => {
    dialog.showSaveDialog = async (_win, options) => {
      globalThis.__verifySaveDefault = options?.defaultPath ?? null;
      return { canceled: false, filePath: fp };
    };
  }, filePath, { label: 'stub the save dialog' });
}

export async function noPersonalVault(ctx) {
  const { ui } = ctx;
  const admin = await ctx.createUser('team');
  const team = await ctx.createTeam(admin, { members: [] });
  const standIns = ctx.providerStandIns({ claude: chatRecordings(3), claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice('memnh', { env: standIns.env });
  await ctx.flows.waitForScreen(device, 'auth');
  await ctx.flows.signIn(device, admin);
  const teamVault = await createTeamVault(device, team, `No home team ${ctx.run.shortId}`);
  await openTeamVaultInUi(device, teamVault);
  const open = (await ui.invoke(device, 'open_vaults_list')).vaults;
  ctx.checkEqual(open.map((v) => v.kind), ['team'], 'only a team vault is open: there is no personal vault');
  ctx.checkEqual((await ui.invoke(device, 'memory_settings_get')).home.current, null, 'there is no memory home');
  ctx.step('a Teams account with only a team vault open');

  const first = await newChat(ctx, device, 'Remember that I like short answers.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  const refused = await agent.callToolRaw('memory_save', { text: PREFERENCE, about: 'you' });
  ctx.checkEqual(refused.data?.code, 'NO_MEMORY_HOME', `the save about the user is refused: ${refused.text}`);
  ctx.check(String(refused.text).includes(SAY_ONCE), `the refusal tells the agent to say so once: ${refused.text}`);
  await ui.waitFor(async () => (await cards(device)).length === 1, { label: 'the card in the chat' });
  const [card] = await cards(device);
  ctx.check(card.state === 'open' && card.text.includes('Keep memories about you in a small personal vault?'), `the chat shows the card: ${card.text}`);
  ctx.checkEqual(card.buttons, ['Create', 'Not now'], 'the card offers Create and Not now');
  await agent.callToolRaw('memory_save', { text: 'I use tabs', about: 'you' });
  ctx.checkEqual((await cards(device)).length, 1, 'a second refused save adds no second card');
  await darkAndSettled(ctx, device);
  await ctx.shot(device, 'memory-no-home-card');
  ctx.step('the agent saved a memory about the user: it was refused and the chat shows one card');

  await ui.clickText(device, 'Not now', { exact: true, selector: `${CARD} button` });
  await ui.waitFor(async () => (await cards(device))[0]?.state === 'declined', { label: 'the card answered Not now' });
  await ctx.shot(device, 'memory-no-home-declined');
  const again = await agent.callToolRaw('memory_save', { text: 'I use tabs', about: 'you' });
  ctx.check(again.data?.code === 'NO_MEMORY_HOME' && !String(again.text).includes('Conduit has asked'), `the agent is refused again with no card promised: ${again.text}`);
  ctx.checkEqual((await cards(device)).map((c) => c.state), ['declined'], 'no new card in that chat after Not now');
  ctx.checkEqual((await ui.invoke(device, 'memory_settings_get')).home.current, null, 'there is still no memory home');
  ctx.step('Not now stopped the card for the rest of that chat');

  const second = await newChat(ctx, device, 'Remember that I like short answers.');
  const secondAgent = await chatAgent(ctx, device, standIns);
  const waiting = await secondAgent.callToolRaw('memory_save', { text: PREFERENCE, about: 'you' });
  ctx.check(waiting.data?.code === 'NO_MEMORY_HOME' && String(waiting.text).includes('Conduit has asked'), `the second chat is refused with a card waiting: ${waiting.text}`);
  await ui.waitFor(async () => (await cards(device))[0]?.state === 'open', { label: "the second chat's card" });
  const file = path.join(path.dirname(vaultAt(ctx, 'memnh')), 'My memories.conduit');
  await stubSaveDialog(ctx, device, file);
  await ui.clickText(device, 'Create', { exact: true, selector: `${CARD} button` });
  await ui.waitForText(device, 'Set a master password');
  const started = await ui.mainEval(device, () => globalThis.__verifySaveDefault, undefined, { label: 'read the save dialog start' });
  ctx.check(String(started).endsWith('My memories.conduit'), `the new vault dialog starts with the name My memories: ${started}`);
  await ui.typeInto(device, PASSWORD_INPUT, PASSWORD);
  await ui.typeInto(device, CONFIRM_INPUT, PASSWORD);
  await ui.clickSelector(device, SUBMIT);
  await ui.waitFor(async () => (await cards(device))[0]?.state === 'created', { timeoutMs: 60_000, label: 'the card answered by the new vault' });
  const home = (await ui.invoke(device, 'memory_settings_get')).home.current;
  ctx.checkEqual(home?.name, 'My memories', 'the new vault is the memory home');
  await ui.waitFor(async () => (await memoryView(device)).notes.some((n) => n.action === 'saved'), { label: 'the note of the save that waited' });
  const [note] = (await memoryView(device)).notes;
  ctx.check(note.text.includes(PREFERENCE) && note.text.includes('My memories') && note.undo, `the waiting save landed in My memories with Undo: ${note.text}`);
  await darkAndSettled(ctx, device);
  await ctx.shot(device, 'memory-no-home-created');
  const teamEntries = (await ui.invoke(device, 'entry_list', {})).filter((e) => e.name === 'Memory');
  ctx.checkEqual(teamEntries.length, 0, 'no memory about the user is in the team vault');
  ctx.step('Create made the vault My memories through the new vault flow; it is the memory home and the waiting save landed in it');

  const third = await newChat(ctx, device, 'Hi.');
  ctx.checkEqual((await firstLoad(ctx, device, third))?.count, 1, 'a new chat loaded the memory from the new vault');
  ctx.check(first !== second && second !== third, 'three separate chats');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('a new chat loaded the memory');
}
