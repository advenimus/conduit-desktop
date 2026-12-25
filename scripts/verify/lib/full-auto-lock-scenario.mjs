// "Allow Full auto" from its locked start: the mode menu says where to allow it, requests for it are
// refused from the window and from an agent, the warning needs its box ticked, and turning it off moves
// an open chat and external agents to Ask for changes while a scheduled chat keeps its setting.

import { randomUUID } from 'node:crypto';
import { askAndAnswer, pendingQuestions } from './approval-flows.mjs';
import { connectExternalAgent } from './external-agents.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { allowThroughTheWarning, cancelSettings, externalAgentModeShown, fullAutoSwitchOn, lockFullAuto, saveSettings } from './settings-flows.mjs';
import { selectOption } from './ui-forms.mjs';

const CHAT = '[data-cv-chat]';
const MODE_BUTTON = `${CHAT} button[data-cv-chat-mode-button]`;
const MENU = 'body > div:not([aria-hidden="true"]) [data-cv-chat-mode-menu]';
const LOCKED = 'Full auto is locked. Allow it in Settings, Chats and agents.';

const NIGHTLY = {
  name: 'Backup check', instructions: 'Check the backups on nas-01.', provider: 'claude', model: null, effort: null,
  reach: 'all', memoryOff: false, timing: { kind: 'daily', hour: 9, minute: 0 },
};

const chatMode = (device) => device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-mode]`)?.getAttribute('data-cv-chat-mode') ?? null, CHAT);

/** Opens the mode menu of the chat in front, faded in, and reads its rows; the menu stays open. */
async function openModeMenu(ctx, device) {
  await ctx.ui.clickSelector(device, MODE_BUTTON);
  const rows = await ctx.ui.waitFor(() => device.page.evaluate((css) => {
    const menu = document.querySelector(css);
    return menu && {
      choices: [...menu.querySelectorAll('[data-cv-chat-mode-option]')].map((o) => o.getAttribute('data-cv-chat-mode-option')),
      locked: menu.querySelector('[data-cv-chat-mode-locked]')?.innerText ?? null,
    };
  }, MENU), { label: 'the approval mode menu' });
  await device.page.evaluate((css) => Promise.all(document.querySelector(css).closest('body > div').getAnimations({ subtree: true }).map((a) => a.finished)), MENU);
  return rows;
}

async function pickMode(ctx, device, mode) {
  await openModeMenu(ctx, device);
  await ctx.ui.clickSelector(device, `${MENU} [data-cv-chat-mode-option="${mode}"]`);
  await ctx.ui.waitFor(async () => (await chatMode(device)) === mode, { label: `the chat in ${mode}` });
}

async function refused(ctx, device, channel, args, what) {
  const result = await ctx.ui.invokeResult(device, channel, args);
  ctx.check(!result.ok && result.error.includes(LOCKED), `${what} is refused, saying where to allow it: ${JSON.stringify(result).slice(0, 200)}`);
}

async function warningAllowsNothing(ctx, device) {
  ctx.checkEqual([await fullAutoSwitchOn(device), (await ctx.ui.invoke(device, 'settings_get')).full_auto_allowed], [false, false], 'the warning alone allows nothing');
  await ctx.shot(device, 'full-auto-warning');
}

export async function fullAutoLock(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  // The app's own start, as on a fresh install: the harness allows Full auto only to set a mode to it.
  const device = await ctx.launchDevice('ap15', { env: standIns.env, settings: { external_agent_mode: undefined } });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ap15'), randomUUID());
  const agent = await connectExternalAgent(ctx, device);
  const act = (label) => askAndAnswer(device, () => agent.callToolRaw('local_shell_create', {}), label);
  const scheduled = async () => (await ctx.ui.invoke(device, 'scheduled_list')).scheduled;

  const held = await ctx.ui.invoke(device, 'settings_get');
  await refused(ctx, device, 'settings_save', { settings: { ...held, external_agent_mode: 'full_auto' } }, 'Full auto for external agents');
  await refused(ctx, device, 'scheduled_create', { ...NIGHTLY, approvalMode: 'full_auto' }, 'a scheduled chat in Full auto');
  const asked = await agent.callToolRaw('scheduled_chat_create', { name: NIGHTLY.name, instructions: NIGHTLY.instructions, provider: 'claude', approval_mode: 'full_auto', vaults: 'all', timing: NIGHTLY.timing });
  ctx.check(asked.isError && asked.text.includes(LOCKED), `an agent's request for one is refused too: ${asked.text.slice(0, 200)}`);
  ctx.checkEqual([await pendingQuestions(device), await scheduled()], [[], []], 'the user was not asked, and nothing was made');
  ctx.step('locked: the window and an agent were refused, with where to allow it');

  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  const menu = await openModeMenu(ctx, device);
  ctx.checkEqual(menu.choices, ['ask', 'ask_for_changes'], 'the mode menu offers the other two modes');
  ctx.check(menu.locked?.includes('Locked. Allow it in Settings, Chats and agents.'), `the Full auto row says it is locked and where to allow it: ${JSON.stringify(menu.locked)}`);
  await ctx.shot(device, 'full-auto-locked-in-menu');
  await ctx.ui.clickSelector(device, `${MENU} [data-cv-chat-mode-locked]`);
  await ctx.ui.waitFor(async () => (await fullAutoSwitchOn(device)) === false, { label: 'Settings opened on the switch, which is off' });
  await ctx.ui.waitFor(() => device.page.evaluate(() => document.querySelector('[data-cv-chat-mode-menu]') === null), { timeoutMs: 2_000, label: 'the mode menu gone once Settings is open' });
  await allowThroughTheWarning(device, { beforeTick: () => warningAllowsNothing(ctx, device) });
  await selectOption(device, 'select[aria-label="External agent approval mode"]', 'full_auto');
  await saveSettings(device);
  ctx.step('the locked row opened Settings; the warning allowed Full auto only once its box was ticked');

  await pickMode(ctx, device, 'full_auto');
  await ctx.ui.typeInto(device, `${CHAT} textarea[aria-label="Message"]`, 'Remember the word APPLE. Reply ok.');
  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="Send"]`);
  await ctx.ui.waitFor(() => device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status') === 'ready' && document.querySelectorAll(`${chat} [data-cv-chat-agent]`).length === 1, CHAT), { label: 'the chat reply' });
  ctx.checkEqual((await act('Deny')).question, null, 'in Full auto an external agent acts without a question');
  const { scheduled: nightly } = await ctx.ui.invoke(device, 'scheduled_create', { ...NIGHTLY, approvalMode: 'full_auto' });

  await lockFullAuto(device);
  await ctx.ui.waitFor(async () => (await chatMode(device)) === 'ask_for_changes', { label: 'the open chat moved to Ask for changes' });
  ctx.checkEqual(await externalAgentModeShown(device), 'ask_for_changes', 'external agents moved to Ask for changes, though Settings was closed with Cancel');
  await cancelSettings(device);
  const after = await act('Deny');
  ctx.check(after.question !== null && after.result.isError, 'the next action of the same external agent asks, and Deny refuses it');
  ctx.checkEqual((await openModeMenu(ctx, device)).choices, ['ask', 'ask_for_changes'], 'the chat is offered the other two modes again');
  await ctx.shot(device, 'full-auto-locked-again');
  await device.page.keyboard.press('Escape');
  ctx.step('turned off: the open chat and external agents moved to Ask for changes at once');

  await ctx.ui.invoke(device, 'scheduled_update', { ...NIGHTLY, id: nightly.id, name: 'Nightly backup check', approvalMode: 'full_auto' });
  ctx.checkEqual((await scheduled()).map((s) => [s.name, s.approvalMode]), [['Nightly backup check', 'full_auto']], 'the scheduled chat kept its setting and can still be renamed');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
}
