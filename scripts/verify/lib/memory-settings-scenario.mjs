// Settings, Memory (spec M4.7) on the live app with the provider stand-ins: an edit there is what the
// next chat loads, a move takes a memory out of the first vault's chats, and "Use memory" off stops
// every chat from loading or saving memories and stays off after a restart.

import path from 'node:path';
import { vaultAt } from './scenario-helpers.mjs';
import { restartDevice } from './trust-flows.mjs';
import { openSettings, cancelSettings } from './settings-flows.mjs';
import { selectOption } from './ui-forms.mjs';
import { chatAgent, chatReaching, chatRecordings, firstLoad, memoryView, newChat, texts } from './memory-scenarios.mjs';

const ITEM = '[data-cv-memory-item]';
const SWITCH = '[data-cv-memory-switch] [role="switch"]';
const OLD = 'My home lab runs Proxmox';
const EDITED = 'My home lab runs Proxmox 8';
const WORK_MEMORY = 'Deploys go out on Fridays';

/** Clicks `label` among the buttons of the memory item that shows `itemText`; null: the item being edited. */
function clickItemButton(device, itemText, label) {
  return device.page.evaluate(({ item, itemText, label }) => {
    const row = [...document.querySelectorAll(item)].find((el) => (itemText === null ? el.querySelector('input[aria-label="Memory text"]') !== null : el.textContent.includes(itemText)));
    const button = [...(row?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === label);
    if (!button) return false;
    button.click();
    return true;
  }, { item: ITEM, itemText, label });
}

async function clickItem(ctx, device, itemText, label) {
  await ctx.ui.waitFor(() => clickItemButton(device, itemText, label), { label: `${label} on "${itemText}"` });
}

const itemTexts = (device) => device.page.evaluate((item) => [...document.querySelectorAll(item)].map((el) => el.querySelector('p')?.textContent ?? ''), ITEM);

async function darkAndSettled(ctx, device) {
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:theme-change', { theme: 'dark' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.documentElement.classList.contains('dark')), { label: 'the dark theme' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.getAnimations().length === 0), { label: 'the theme change settled' });
}

const switchState = (device) => device.page.evaluate((css) => document.querySelector(css)?.getAttribute('aria-checked') ?? null, SWITCH);

export async function settingsPage(ctx) {
  const password = 'verify-memory-password-8';
  const standIns = ctx.providerStandIns({ claude: chatRecordings(5), claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice('memst', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  const dir = path.dirname(vaultAt(ctx, 'memst'));
  const [homeFile, workFile] = [path.join(dir, 'Home.conduit'), path.join(dir, 'Work.conduit')];
  await ctx.flows.createVault(device, homeFile, password);
  await ctx.ui.invoke(device, 'vault_create', { filePath: workFile, masterPassword: password });
  await ctx.ui.invoke(device, 'startup_vault_set', { kind: 'personal', path: homeFile });
  const open = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults;
  const idOf = (file) => open.find((v) => v.path === file)?.id;
  const [home, work] = [idOf(homeFile), idOf(workFile)];
  ctx.check(Boolean(home && work), 'both personal vaults are open');

  await newChat(ctx, device, 'Remember these.', { first: true });
  const agent = await chatAgent(ctx, device, standIns);
  await agent.callTool('memory_save', { text: OLD, about: 'vault', vault: home });
  await agent.callTool('memory_save', { text: WORK_MEMORY, about: 'vault', vault: work });
  ctx.step('the agent saved one memory in Home and one in Work');

  await openSettings(device, 'memory');
  await ctx.ui.waitFor(async () => (await itemTexts(device)).length === 2, { label: 'both memories on the Settings, Memory page' });
  ctx.checkEqual((await itemTexts(device)).sort(), [OLD, WORK_MEMORY].sort(), 'the page lists both memories with their opened text');
  const groups = await device.page.evaluate(() => [...document.querySelectorAll('[data-cv-memory-vault] h3')].map((h) => h.textContent));
  ctx.checkEqual(groups, ['Home', 'Work'], 'the page groups them by vault');
  await darkAndSettled(ctx, device);
  await ctx.shot(device, 'memory-settings-two-vaults');
  ctx.step('Settings, Memory lists each vault with its memory');

  await clickItem(ctx, device, OLD, 'Edit');
  await ctx.ui.typeInto(device, 'input[aria-label="Memory text"]', EDITED);
  await clickItem(ctx, device, null, 'Save');
  await ctx.ui.waitFor(async () => (await itemTexts(device)).includes(EDITED), { label: 'the edited memory on the page' });
  await cancelSettings(device);
  const afterEdit = await newChat(ctx, device, 'Hi after the edit.');
  ctx.checkEqual((await firstLoad(ctx, device, afterEdit))?.count, 2, 'a new chat loaded both memories');
  const edited = texts(await (await chatAgent(ctx, device, standIns)).callTool('memory_list', {}));
  ctx.checkEqual(edited, [EDITED, WORK_MEMORY].sort(), 'the new chat has the edited text, not the old one');
  ctx.step('an edit in Settings is what the next chat loads');

  await openSettings(device, 'memory');
  await ctx.ui.waitFor(async () => (await itemTexts(device)).includes(EDITED), { label: 'the page again' });
  await darkAndSettled(ctx, device);
  await clickItem(ctx, device, EDITED, 'Move');
  await ctx.ui.waitForText(device, 'Move memory');
  await selectOption(device, '[role=dialog] select', work);
  await ctx.shot(device, 'memory-settings-move');
  const confirmed = await device.page.evaluate(() => {
    const dialog = [...document.querySelectorAll('[role=dialog]')].find((d) => d.textContent.includes('Move memory') && !d.querySelector('[data-cv-settings-body]'));
    const button = [...(dialog?.querySelectorAll('button') ?? [])].find((b) => b.textContent.trim() === 'Move');
    button?.click();
    return Boolean(button);
  });
  ctx.check(confirmed, 'the move dialog has its Move button');
  await ctx.ui.waitFor(() => device.page.evaluate(() => ![...document.querySelectorAll('[role=dialog]')].some((d) => d.textContent.includes('Move memory'))), { label: 'the move dialog closed' });
  await ctx.ui.waitFor(async () => {
    const groupsNow = await device.page.evaluate(() => [...document.querySelectorAll('[data-cv-memory-vault]')].map((g) => [g.getAttribute('data-cv-memory-vault'), g.querySelectorAll('[data-cv-memory-item]').length]));
    return JSON.stringify(groupsNow) === JSON.stringify([[home, 0], [work, 2]]);
  }, { label: 'the memory in Work on the page' });
  await cancelSettings(device);
  const onlyHome = await chatReaching(ctx, device, [home], 'Hi from Home.');
  ctx.checkEqual((await firstLoad(ctx, device, onlyHome))?.count ?? 0, 0, 'a chat limited to Home loads no memory: the moved one is no longer there');
  const onlyWork = await chatReaching(ctx, device, [work], 'Hi from Work.');
  ctx.checkEqual((await firstLoad(ctx, device, onlyWork))?.count, 2, 'a chat limited to Work loads both memories');
  ctx.checkEqual(texts(await (await chatAgent(ctx, device, standIns)).callTool('memory_list', {})), [EDITED, WORK_MEMORY].sort(), 'the moved memory is in Work');
  ctx.step('a move takes the memory out of the first vault: a chat limited to it loads nothing, a chat limited to Work loads it');

  await openSettings(device, 'memory');
  await ctx.ui.waitFor(async () => (await itemTexts(device)).length === 2, { label: 'the page again' });
  await darkAndSettled(ctx, device);
  await selectOption(device, 'select[aria-label="Memory home"]', work);
  await ctx.ui.waitFor(async () => (await ctx.ui.invoke(device, 'memory_settings_get')).home.current?.id === work, { label: 'the memory home picked' });
  ctx.checkEqual((await ctx.ui.invoke(device, 'memory_settings_get')).home.chosen, true, 'the pick is kept as the memory home');
  await ctx.shot(device, 'memory-settings-home-picker');
  ctx.step('the memory home picker keeps Work as the home');

  await ctx.ui.waitFor(async () => (await switchState(device)) === 'true', { label: 'the Use memory switch on' });
  await device.page.evaluate((css) => document.querySelector(css).click(), SWITCH);
  await ctx.ui.waitFor(async () => (await switchState(device)) === 'false', { label: 'the Use memory switch off' });
  await cancelSettings(device);
  const afterOff = await newChat(ctx, device, 'Hi with memory off.');
  ctx.checkEqual(await firstLoad(ctx, device, afterOff), null, 'with Use memory off a new chat loads nothing');
  ctx.checkEqual((await memoryView(device)).loaded, null, 'and shows no memories line');
  const refused = await (await chatAgent(ctx, device, standIns)).callToolRaw('memory_save', { text: 'I like tea', about: 'you' });
  ctx.check(refused.data?.code === 'MEMORY_OFF' && String(refused.data?.error).includes('Memory is off in this chat.'), `an attempt to remember is refused: ${refused.text}`);
  ctx.step('with Use memory off a new chat loaded nothing and could not save');

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  ctx.checkEqual((await ctx.ui.invoke(restarted, 'memory_settings_get')).useMemory, false, 'after quitting and reopening, Use memory is still off');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'every chat matched its recording');
  ctx.step('Use memory stayed off after a restart');
}
