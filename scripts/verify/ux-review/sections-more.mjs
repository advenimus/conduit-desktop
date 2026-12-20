// Session cards, vault reach chips, a paused chat, scheduled chats, Settings AI, provider errors.

import fs from 'node:fs';
import path from 'node:path';
import {
  CHAT, LIST, MESSAGE_BOX, PASSWORD, SIZES, answer, chatState, currentChatId, headerMetrics, injectChatEvent, launchReviewDevice, openChatTab,
  sendAndWaitForReply, sendOnly, waitForCard,
} from './review-kit.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { setCheckbox, selectOption, selectChatMode } from '../lib/ui-forms.mjs';
import { openSettings } from '../lib/settings-flows.mjs';
import { answerQuestion, waitForQuestion } from '../lib/approval-flows.mjs';
import { lookSettings } from '../lib/restyle-flows.mjs';
import { mainEval, waitFor } from '../lib/ui.mjs';

const PAUSED = `${CHAT} [data-cv-chat-paused]`;
const REACH_PICKER = '[data-cv-chat-reach-picker]';
const DIALOG = '[role="dialog"]';

export const sessions = {
  id: 'sessions',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
    const d = await launchReviewDevice(ctx, rec, 'se', standIns);
    await openChatTab(ctx, d);
    await sendAndWaitForReply(ctx, d, 'Open a shell and look around.', 1);
    const chatId = await currentChatId(ctx, d);
    const agent = await ctx.connectMcp(d);
    const { session_id: shell } = await agent.callTool('local_shell_create', {});
    await agent.callToolRaw('terminal_execute', { connection_id: shell, command: 'echo hello from the agent' });
    const inject = async () => {
      await injectChatEvent(d, { chatId, event: { type: 'tool_call', id: 'ux-open', name: 'mcp__conduit__local_shell_create', input: {} } });
      await injectChatEvent(d, { chatId, event: { type: 'tool_result', id: 'ux-open', output: JSON.stringify({ session_id: shell }), isError: false } });
      await injectChatEvent(d, { chatId, event: { type: 'text_delta', text: 'I opened a shell. Say the word and I will run commands in it.' } });
    };
    const showCard = async (state) => {
      await ctx.ui.clickSelector(d, '[data-tabbar] [data-cv-tab="__chat__"]');
      if ((await d.page.$(`${CHAT} [data-cv-session-card]`)) === null) await inject();
      await ctx.ui.waitFor(async () => (await d.page.$(`${CHAT} [data-cv-session-card="${state}"]`)) !== null, { label: `the ${state} session card` });
      await ctx.ui.sleep(900);
    };
    await inject();
    await showCard('agent');
    await rec.shot(d, 'session-card-agent', 'Session card: the agent is using the shell (Take over offered)');
    await ctx.ui.clickText(d, 'Take over', { exact: true, selector: `${CHAT} [data-cv-session-card] button` });
    await ctx.ui.sleep(1500);
    await showCard('user');
    rec.note('session-split-header', await headerMetrics(d));
    await rec.shot(d, 'session-card-user', 'Take over opens the session beside the chat; the card shows Hand back');
    await ctx.ui.clickText(d, 'Hand back', { exact: true, selector: `${CHAT} [data-cv-session-card] button` });
    await showCard('agent');
    await ctx.ui.invoke(d, 'terminal_close', { sessionId: shell });
    await ctx.ui.sleep(800);
    await showCard('closed');
    await rec.shot(d, 'session-card-closed', 'Session card after the session closed');
  },
};

export const reach = {
  id: 'reach',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['vault-reach'] });
    const d = await launchReviewDevice(ctx, rec, 're', standIns, { createVault: false });
    const dir = path.dirname(vaultAt(ctx, 're', rec.tag));
    await ctx.flows.createVault(d, path.join(dir, 'Work.conduit'), PASSWORD);
    await ctx.ui.invoke(d, 'vault_create', { filePath: path.join(dir, 'Clinic.conduit'), masterPassword: PASSWORD });
    await openChatTab(ctx, d);
    await rec.shot(d, 'reach-new-chat-all', 'New chat, two vaults open, reaching all open vaults');
    await setCheckbox(d, 'All open vaults', false, { scope: REACH_PICKER });
    await setCheckbox(d, 'Clinic', false, { scope: REACH_PICKER });
    await selectChatMode(d, 'ask');
    await rec.shot(d, 'reach-new-chat-one', 'New chat limited to one vault');
    await sendOnly(ctx, d, 'List the entries in Work.');
    await waitForCard(ctx, d);
    await answer(ctx, d, 'Allow once');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 1 && !(await chatState(d))?.card, { label: 'reply 1' });
    await sendOnly(ctx, d, 'List the entries in Clinic.');
    await ctx.ui.waitFor(async () => (await chatState(d))?.agent.length === 2 && (await chatState(d))?.status === 'ready', { label: 'reply 2' });
    await rec.shot(d, 'reach-refused', 'A call to a vault out of reach is refused (tool row output)');
    await d.page.evaluate((chat) => document.querySelectorAll(`${chat} details[data-cv-chat-tool]`).forEach((el) => (el.open = true)), CHAT);
    await rec.shot(d, 'reach-refused-open', 'The refusal text in the opened tool row');
    await ctx.ui.clickSelector(d, `${CHAT} [data-cv-chat-header] button[data-cv-chat-reach]`);
    await ctx.ui.sleep(400);
    await rec.shot(d, 'reach-picker-open', 'The reach picker opened from the header chips');
  },
};

async function relaunch(ctx, rec, d, standIns, prefix) {
  const name = d.name;
  await ctx.quitDevice(d);
  const next = await ctx.launchDevice(name, { colorScheme: rec.mode, env: { CV_KEEP_POPUPS: '1', ...standIns.env }, settings: lookSettings(rec.mode) });
  const { w, h } = SIZES[rec.size];
  await mainEval(next, ({ BrowserWindow }, s) => {
    const win = BrowserWindow.getAllWindows().find((x) => !x.isDestroyed() && !x.webContents.getURL().includes('.html'));
    win.setMinimumSize(Math.min(s.w, 1024), Math.min(s.h, 700));
    win.setContentSize(s.w, s.h);
    win.center();
  }, { w, h }, { label: 'size the window' });
  await waitFor(async () => (await next.page.evaluate(() => window.innerWidth)) === w, { timeoutMs: 15_000, label: 'window size' });
  void prefix;
  return next;
}

export const paused = {
  id: 'paused',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
    const d = await launchReviewDevice(ctx, rec, 'pa', standIns, { vaultDirs: ['pa', rec.tag] });
    await openChatTab(ctx, d);
    await sendOnly(ctx, d, 'Call echo with survives?');
    await waitForCard(ctx, d);
    const restarted = await relaunch(ctx, rec, d, standIns, 'pa');
    await ctx.flows.waitForScreen(restarted, 'hub');
    await ctx.flows.openVault(restarted, vaultAt(ctx, 'pa', rec.tag), PASSWORD, { expect: 'unlocked' });
    await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
    await ctx.ui.waitFor(async () => (await restarted.page.$(PAUSED)) !== null, { label: 'the paused banner' });
    await rec.shot(restarted, 'paused-after-restart', 'A chat paused because Conduit closed');
    await ctx.ui.clickText(restarted, 'Continue', { exact: true, selector: `${PAUSED} button` });
    await waitForCard(ctx, restarted);
    await rec.shot(restarted, 'paused-asked-again', 'After Continue: the question is asked again');
    await answer(ctx, restarted, 'Allow once');
    await ctx.ui.waitFor(async () => (await chatState(restarted))?.status === 'ready', { label: 'ready again' });
    await rec.shot(restarted, 'paused-continued', 'After Continue: the Continue message in the chat');
  },
};

export const pausedLock = {
  id: 'paused-lock',
  async run(ctx, rec) {
    if (rec.size === 'small') return;
    const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
    const d = await launchReviewDevice(ctx, rec, 'pl', standIns, { createVault: false });
    const dir = path.dirname(vaultAt(ctx, 'pl', rec.tag));
    await ctx.flows.createVault(d, path.join(dir, 'Work.conduit'), PASSWORD);
    await ctx.ui.invoke(d, 'vault_create', { filePath: path.join(dir, 'Clinic.conduit'), masterPassword: PASSWORD });
    await openChatTab(ctx, d);
    await setCheckbox(d, 'All open vaults', false, { scope: REACH_PICKER });
    await setCheckbox(d, 'Clinic', false, { scope: REACH_PICKER });
    await selectChatMode(d, 'ask');
    await sendOnly(ctx, d, 'Call echo with survives?');
    await waitForCard(ctx, d);
    const lockButton = '[data-cv-vault-section][data-cv-vault-name="Work"] [data-cv-vault-lock]';
    if ((await d.page.$(lockButton)) === null) await ctx.ui.clickText(d, 'Vaults', { exact: true });
    await ctx.ui.clickSelector(d, lockButton);
    await ctx.ui.waitFor(async () => (await d.page.$('[data-cv-lock-warning]')) !== null, { label: 'the lock warning' });
    await rec.shot(d, 'lock-warning', 'Locking a vault a chat is using: the warning dialog');
    await ctx.ui.clickText(d, 'Lock and pause 1 chat', { exact: true, selector: `${DIALOG} button` });
    await ctx.ui.waitFor(async () => (await d.page.$(PAUSED)) !== null, { label: 'the paused banner' });
    await rec.shot(d, 'paused-vault-locked', 'A chat paused because its vault was locked (Unlock offered)');
  },
};

export const scheduled = {
  id: 'scheduled',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['mode-ask'] });
    const d = await launchReviewDevice(ctx, rec, 'sc', standIns, { settings: { external_agent_mode: 'full_auto' } });
    await openChatTab(ctx, d);
    await ctx.ui.clickSelector(d, `${LIST} [data-cv-scheduled-toggle]`);
    await rec.shot(d, 'scheduled-empty', 'Scheduled view opened with nothing scheduled');
    await ctx.ui.clickText(d, 'New scheduled chat', { exact: true, selector: `${LIST} button` });
    await ctx.ui.waitFor(async () => (await d.page.$('[data-cv-scheduled-dialog]')) !== null, { label: 'scheduled dialog' });
    await rec.shot(d, 'scheduled-dialog-new', 'New scheduled chat dialog, empty');
    await ctx.ui.clickText(d, 'Create', { exact: true, selector: '[data-cv-scheduled-dialog] button' });
    await ctx.ui.sleep(500);
    await rec.shot(d, 'scheduled-dialog-validation', 'Create pressed with nothing filled in');
    await ctx.ui.typeInto(d, '[data-cv-scheduled-dialog] input[aria-label="Name"]', 'Backup check');
    await ctx.ui.typeInto(d, '[data-cv-scheduled-dialog] textarea[aria-label="Instructions"]', 'Check the backups on nas-01 and tell me if any failed last night.');
    await selectOption(d, '[data-cv-scheduled-dialog] select[aria-label="Repeats"]', 'weekly');
    await selectOption(d, '[data-cv-scheduled-dialog] select[aria-label="Approval mode"]', 'full_auto');
    await rec.shot(d, 'scheduled-dialog-filled', 'Dialog filled: weekly, Full auto');
    await ctx.ui.clickText(d, 'Create', { exact: true, selector: '[data-cv-scheduled-dialog] button' });
    await ctx.ui.waitFor(async () => (await d.page.$('[data-cv-scheduled-chat]')) !== null, { label: 'the scheduled row' });
    await ctx.ui.sleep(500);
    await rec.shot(d, 'scheduled-list', 'Scheduled view with one scheduled chat');
    const row = '[data-cv-scheduled-chat] [role="button"], [data-cv-scheduled-chat] button';
    await d.page.hover('[data-cv-scheduled-chat]');
    await rec.shot(d, 'scheduled-row-hover', 'A scheduled row on hover: Run now and More');
    void row;

    const agent = await ctx.connectMcp(d);
    const calling = agent.callToolRaw('scheduled_chat_create', {
      name: 'Nightly patch report',
      instructions: 'Summarize which servers need patches and open nothing.',
      provider: 'claude',
      approval_mode: 'full_auto',
      vaults: 'all',
      timing: { kind: 'daily', hour: 2, minute: 30 },
    });
    calling.catch(() => {});
    const question = await waitForQuestion(d, { timeoutMs: 30_000 });
    await rec.shot(d, 'scheduled-agent-question', 'An agent asks to create a scheduled chat (always asks, Once or Deny)');
    await answerQuestion(d, question, 'Deny');
    await calling;
  },
};

async function scrollSettingsTo(d, fraction) {
  await d.page.evaluate((f) => {
    const root = document.querySelector('[data-cv-settings]');
    const scrollers = [...(root?.querySelectorAll('*') ?? [])].filter((el) => el.scrollHeight > el.clientHeight + 20 && /(auto|scroll)/.test(getComputedStyle(el).overflowY));
    const el = scrollers.sort((a, b) => b.clientHeight - a.clientHeight)[0];
    if (el) el.scrollTop = (el.scrollHeight - el.clientHeight) * f;
  }, fraction);
  await new Promise((r) => setTimeout(r, 300));
}

export const settings = {
  id: 'settings',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['account-read-chatgpt'] });
    const d = await launchReviewDevice(ctx, rec, 'ai', standIns);
    await openSettings(d, 'ai/agent');
    await ctx.ui.waitFor(async () => (await d.page.evaluate(() => document.querySelector('[data-cv-settings] [data-cv-provider="codex"]')?.innerText ?? '')).includes('Not checked'), { label: 'the install check' });
    await rec.shot(d, 'settings-ai-top', 'Settings, Chats and agents: top of the tab with the provider rows');
    await ctx.ui.clickText(d, 'Check sign-in', { exact: true });
    await ctx.ui.waitFor(async () => (await d.page.evaluate(() => document.querySelector('[data-cv-settings] [data-cv-provider="codex"]')?.innerText ?? '')).includes('Signed in'), { label: 'the sign-in check' });
    await rec.shot(d, 'settings-ai-signed-in', 'Settings, Chats and agents: after Check sign-in');
    await scrollSettingsTo(d, 0.5);
    await rec.shot(d, 'settings-ai-middle', 'Settings, Chats and agents: middle of the tab');
    await scrollSettingsTo(d, 1);
    await rec.shot(d, 'settings-ai-bottom', 'Settings, Chats and agents: bottom of the tab');
  },
};

function shellStub(dir, name, versionLine) {
  const file = path.join(dir, 'bin', name);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `#!/bin/sh\necho "${versionLine}"\n`, { mode: 0o755 });
}

async function errorChat(ctx, rec, d, prefix) {
  await openChatTab(ctx, d);
  await ctx.ui.sleep(2500);
  await rec.shot(d, `${prefix}-start`, 'Start view for this error case, before anything is typed');
  await ctx.ui.typeInto(d, MESSAGE_BOX, 'Hello there');
  await rec.shot(d, `${prefix}-typed`, 'After typing a message: Send stays off with the reason in its tooltip');
}

export const errors = {
  id: 'errors',
  async run(ctx, rec) {
    // Claude not installed: only a Codex stand-in exists, and PATH holds no Claude.
    const noClaude = ctx.providerStandIns({ codex: ['account-read-chatgpt'] });
    let d = await launchReviewDevice(ctx, rec, 'e1', noClaude, { env: { PATH: '/usr/bin:/bin' } });
    await errorChat(ctx, rec, d, 'err-missing');
    await openSettings(d, 'ai/agent');
    await ctx.ui.sleep(1500);
    await rec.shot(d, 'err-missing-settings', 'Settings, Chats and agents with Claude not installed');
    await ctx.quitDevice(d);

    // Claude too old: a stub that reports an old version.
    const tooOld = ctx.providerStandIns({ codex: ['account-read-chatgpt'] });
    shellStub(tooOld.dir, 'claude', '2.0.1 (Claude Code)');
    d = await launchReviewDevice(ctx, rec, 'e2', tooOld, { env: { PATH: '/usr/bin:/bin' } });
    await errorChat(ctx, rec, d, 'err-old');
    await openSettings(d, 'ai/agent');
    await ctx.ui.sleep(1500);
    await rec.shot(d, 'err-old-settings', 'Settings, Chats and agents with Claude too old');
    await ctx.quitDevice(d);

    // Codex signed out: the one recording from the real provider.
    const signedOut = ctx.providerStandIns({ codex: ['signed-out-at-start'] });
    d = await launchReviewDevice(ctx, rec, 'e3', signedOut);
    await openChatTab(ctx, d);
    await ctx.ui.clickText(d, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(d, 'Chat with Codex');
    await sendOnly(ctx, d, 'Hello there');
    await ctx.ui.sleep(2500);
    await rec.shot(d, 'err-signed-out', 'Codex chat with an expired sign-in');
    await ctx.quitDevice(d);

    // A turn that ends in an error result.
    const failing = ctx.providerStandIns({ claude: ['error-result'] });
    d = await launchReviewDevice(ctx, rec, 'e4', failing);
    await openChatTab(ctx, d);
    await sendOnly(ctx, d, 'Do the thing');
    await ctx.ui.sleep(2500);
    await rec.shot(d, 'err-turn', 'A turn that ended in an error');
  },
};

export const terminal = {
  id: 'terminal',
  async run(ctx, rec) {
    const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'] });
    const d = await launchReviewDevice(ctx, rec, 'tm', standIns);
    await openChatTab(ctx, d);
    await ctx.ui.clickSelector(d, '[data-cv-chat-start-terminal]');
    await ctx.ui.sleep(2500);
    await rec.shot(d, 'terminal-chat', 'A chat started in a terminal');
  },
};
