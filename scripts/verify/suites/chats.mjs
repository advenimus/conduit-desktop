// Native Claude and Codex chats, run on the provider stand-ins. Every scenario is wrapped in
// onProviderStandIns: a device launched without the stand-ins env fails the scenario before it starts,
// so no scenario ever runs the owner's real Claude Code or Codex or uses their plan. The runnable
// scenarios prove that plumbing; the chat checks are pending until the changes that build chats
// replace them with runs.

import fs from 'node:fs';
import path from 'node:path';
import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { cancelSettings, openSettings } from '../lib/settings-flows.mjs';
import { restartDevice } from '../lib/trust-flows.mjs';

const PASSWORD = 'verify-chats-password-1';
const PROVIDER_ROW = (program) => `[data-cv-settings] [data-cv-provider="${program}"]`;

const startLine = (s) => `${s.program} ${s.args.join(' ')}`;

function rowText(device, program) {
  return device.page.evaluate((css) => document.querySelector(css)?.innerText ?? null, PROVIDER_ROW(program));
}

/**
 * Settings, AI shows where each provider program is, its version against the tested one and, on
 * request, how it is signed in. Finding the programs starts neither; every start went to a stand-in.
 */
async function providerCheckOnStandIns(ctx) {
  const { flows } = ctx;
  const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['account-read-chatgpt'] });
  const device = await ctx.launchDevice('ch1', { env: standIns.env });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ch1'), PASSWORD);

  const found = await ctx.ui.invoke(device, 'engine_check_availability');
  ctx.checkEqual(found, { 'claude-code': true, codex: true }, 'the app finds Claude and Codex');
  ctx.checkEqual(await ctx.providerSpawns(device), [], 'finding the programs started neither of them');

  await openSettings(device, 'ai/agent');
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Sign-in not checked yet'), { label: 'the install check in Settings, AI' });
  const installed = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(installed.claude.startsWith('Claude\n') && installed.claude.includes('Version 2.1.335, tested'), `Claude shows its tested version: ${JSON.stringify(installed.claude)}`);
  ctx.check(installed.codex.startsWith('Codex\n') && installed.codex.includes('Version 0.173.0, tested'), `Codex shows its tested version: ${JSON.stringify(installed.codex)}`);
  const onOpening = new Set((await ctx.providerSpawns(device)).map(startLine));
  ctx.checkEqual([...onOpening].sort(), ['claude --version', 'codex --version'], 'opening Settings, AI only asked each program its version');

  await ctx.ui.clickText(device, 'Check sign-in', { exact: true });
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Signed in with ChatGPT plan'), { label: 'the sign-in check in Settings, AI' });
  const signedIn = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(signedIn.claude.includes('Signed in with Claude subscription'), `Claude shows the Claude subscription: ${JSON.stringify(signedIn.claude)}`);
  ctx.check(!/<email>|<org id>|<organisation>|<user id>/.test(JSON.stringify(signedIn)), 'no email, organisation or user id is shown');
  await ctx.shot(device, 'settings-ai-providers');
  await cancelSettings(device);

  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['claude --version', 'claude auth status --json', 'codex --version', 'codex app-server'], 'every start the app made went to a stand-in');
  ctx.checkEqual(starts.filter((s) => !s.endsWith('--version')).sort(), ['claude auth status --json', 'codex app-server'], 'the sign-in was asked once, on request');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`Settings, AI shows: ${signedIn.claude.split('\n').join(' | ')}; ${signedIn.codex.split('\n').join(' | ')}`);
}

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;

function chatState(device) {
  return device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    if (!root) return null;
    const texts = (sel) => [...root.querySelectorAll(sel)].map((el) => el.innerText.trim());
    return {
      user: texts('[data-cv-chat-user]'),
      agent: texts('[data-cv-chat-agent]'),
      notes: texts('[data-cv-chat-note]'),
      status: root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      signIn: root.querySelector('[data-cv-chat-sign-in]')?.innerText ?? null,
      provider: root.querySelector('[data-cv-chat-provider]')?.innerText.trim() ?? null,
      firstTab: document.querySelector('[data-tabbar] [data-cv-tab]')?.getAttribute('data-cv-tab') ?? null,
    };
  }, CHAT);
}

async function setTheme(ctx, device, theme) {
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:theme-change', { theme });
  await ctx.ui.sleep(900);
}

/** Sends a message and waits for its reply; `shotWhileRunning` photographs the chat right after Send. */
async function sendInChat(ctx, device, text, replies, shotWhileRunning) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
  if (shotWhileRunning) await ctx.shot(device, shotWhileRunning);
  await ctx.ui.waitFor(async () => {
    const s = await chatState(device);
    return s?.agent.length === replies && s.status === 'ready';
  }, { label: `reply ${replies} in the chat` });
}

/** A device with a vault open and the Chat tab shown. */
async function openChatTab(ctx, name, standIns) {
  const device = await ctx.launchDevice(name, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, name), PASSWORD);
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  return device;
}

/** Records, in the main process, every chat event sent to the window, so a renderer reload cannot lose one. */
function recordChatEvents(ctx, device) {
  return ctx.ui.mainEval(device, (electron) => {
    const contents = electron.BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    globalThis.__cvChatEvents = [];
    contents.send = (channel, ...args) => {
      if (channel === 'chat:event') globalThis.__cvChatEvents.push(args[0]);
      return send(channel, ...args);
    };
  }, undefined, { label: 'record the chat events' });
}

/**
 * The Chat tab, first in the middle pane, starts a Claude chat on the first message; each message gets
 * its reply streamed into the pane, all from one Claude process with only Conduit's tools.
 */
async function sendAndReply(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await openChatTab(ctx, 'ch3', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  ctx.checkEqual((await chatState(device)).firstTab, '__chat__', 'the chat is the first tab in the middle pane');

  await setTheme(ctx, device, 'dark');
  await sendInChat(ctx, device, 'Remember the word APPLE. Reply ok.', 1, 'chat-running-dark');
  await ctx.shot(device, 'chat-reply-dark');
  await setTheme(ctx, device, 'light');
  await sendInChat(ctx, device, 'Remember the word BANANA. Reply ok.', 2, 'chat-running-light');
  await ctx.shot(device, 'chat-reply-light');

  const state = await chatState(device);
  ctx.checkEqual(state.user, ['Remember the word APPLE. Reply ok.', 'Remember the word BANANA. Reply ok.'], 'both messages show in order');
  ctx.checkEqual(state.agent, ['ok', 'ok'], 'each message got its reply, in order');
  ctx.checkEqual(state.notes, [], 'no error or note in the chat');
  ctx.checkEqual(state.signIn, 'Signed in with Claude subscription', 'the chat shows the sign-in method');

  const launches = standIns.claude.state().log.filter((l) => l.kind === 'launch');
  ctx.checkEqual(launches.length, 1, 'one Claude process served both messages');
  const args = launches[0].args;
  for (const flag of ['--strict-mcp-config', '--setting-sources=', '--tools=', '--permission-mode=default']) {
    ctx.check(args.includes(flag), `Claude was started with ${flag}: ${args.join(' ')}`);
  }
  ctx.check(args.join(' ').includes('"disableClaudeAiConnectors":true'), `Claude was started with the claude.ai connectors off: ${args.join(' ')}`);
  const chatStarts = (await ctx.providerSpawns(device)).filter((s) => s.program === 'claude' && s.args.includes('stream-json'));
  ctx.checkEqual(chatStarts.length, 1, 'the app started one chat process, and it reached the stand-in');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step(`the chat replied ${JSON.stringify(state.agent)} from one Claude process`);
}

const CODEX_PROMPT = 'SAY slow150 Hello from the stand-in model, streamed in parts.';
const CODEX_REPLY = 'Hello from the stand-in model, streamed in parts. ';

/**
 * A Codex chat on the stand-in, started from the Chat tab like a Claude chat: the reply streams in
 * parts into the same pane, every program start went to the stand-in, and the chat ran with Conduit's
 * settings, its own tools and the user's own `conduit` server off.
 */
async function codexReply(ctx) {
  const standIns = ctx.providerStandIns({ codex: ['stream-reply'], codexUserMcpServers: ['conduit'] });
  const device = await openChatTab(ctx, 'ch4', standIns);
  await recordChatEvents(ctx, device);

  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Codex');
  await sendInChat(ctx, device, CODEX_PROMPT, 1);
  await ctx.shot(device, 'codex-chat-reply');

  const state = await chatState(device);
  ctx.checkEqual(state.provider, 'Codex', 'the chat header names Codex');
  ctx.checkEqual(state.user, [CODEX_PROMPT], 'the message shows in the chat');
  ctx.checkEqual(state.agent, [CODEX_REPLY.trim()], 'the reply shows in the chat, as a Claude reply does');
  ctx.checkEqual(state.notes, [], 'no error or note in the chat');

  const events = (await ctx.ui.mainEval(device, () => globalThis.__cvChatEvents, undefined, { label: 'read the chat events' })).map((e) => e.event);
  const deltas = events.filter((e) => e.type === 'text_delta').map((e) => e.text);
  ctx.check(deltas.length > 1, `the reply arrived in ${deltas.length} parts`);
  ctx.checkEqual(deltas.join(''), CODEX_REPLY, 'the reply reads in order');
  ctx.checkEqual(events.at(-1), { type: 'turn_ended', outcome: 'done' }, 'the reply ended');

  const [start] = standIns.codex.state().log.filter((e) => e.method === 'thread/start');
  ctx.checkEqual(
    { reviewer: start.params.approvalsReviewer, sandbox: start.params.sandbox, shell: start.params.config['features.shell_tool'], users: start.params.config['mcp_servers.conduit.enabled'] },
    { reviewer: 'user', sandbox: 'read-only', shell: false, users: false },
    'the chat asked the user about approvals, stayed read-only, had no shell and the user\'s own conduit server off',
  );
  const own = start.params.config['mcp_servers.conduit_app'];
  ctx.checkEqual({ timeout: own?.tool_timeout_sec, token: own?.env?.CONDUIT_AGENT_TOKEN }, { timeout: 3600, token: '<set>' }, 'Conduit\'s own tools were attached with a session token and a set tool timeout');
  ctx.check(/[\\/]codex-chat$/.test(start.params.cwd), `the chat ran in Conduit's own folder: ${start.params.cwd}`);

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  await ctx.ui.waitForText(device, 'Chat with Codex');
  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['codex --version', 'codex app-server'], 'every start the app made went to the Codex stand-in');
  ctx.checkEqual(starts.filter((s) => s === 'codex app-server').length, 1, 'one app-server served the chat');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`a Codex chat replied in the Chat tab: ${JSON.stringify(deltas.join(''))}`);
}

const SAVED_DIR = ['chats', 'saved'];

function savedFiles(device) {
  const dir = path.join(device.dataDir, ...SAVED_DIR);
  return fs.existsSync(dir) ? fs.readdirSync(dir).sort().map((name) => ({ name, text: fs.readFileSync(path.join(dir, name), 'latin1') })) : [];
}

/**
 * A chat is saved as it goes, encrypted on this computer: after a quit and a fresh start it is back in
 * the Chat tab, read with no password, and its words never sit on disk in the clear.
 */
async function savedAcrossRestart(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await openChatTab(ctx, 'ch5', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await sendInChat(ctx, device, 'Remember the word APPLE. Reply ok.', 1);
  await sendInChat(ctx, device, 'Remember the word BANANA. Reply ok.', 2);
  const before = await chatState(device);

  const files = savedFiles(device);
  ctx.checkEqual(files.map((f) => f.name.replace(/^[0-9a-f-]{36}/, '<chat>')), ['<chat>.chat', 'chats.key'], 'one chat file and its sealed key in the data folder');
  ctx.check(files.every((f) => !/APPLE|BANANA|user_message|Remember/.test(f.text)), 'no word of the chat is on disk in the clear');

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  const latest = await ctx.ui.invoke(restarted, 'chat_saved_latest');
  ctx.checkEqual(latest.status, 'saved', 'the saved chats open after the restart');
  ctx.checkEqual(latest.chat?.events.filter((e) => e.type === 'user_message').map((e) => e.text), before.user, 'the saved chat reads back with no vault open and no password asked');
  ctx.checkEqual(latest.chat?.live, false, 'the chat is not running after the restart');

  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch5'), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.agent.length === 2, { label: 'the saved chat in the Chat tab' });
  const after = await chatState(restarted);
  ctx.checkEqual({ user: after.user, agent: after.agent }, { user: before.user, agent: before.agent }, 'the chat is there after the restart, every message in order');
  ctx.checkEqual(after.status, 'ended', 'the chat shows it no longer runs');
  ctx.checkEqual(after.notes, [], 'no note: nothing in the chat was lost');
  await ctx.shot(restarted, 'chat-after-restart');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step(`after a restart the Chat tab shows ${after.user.length} messages and ${after.agent.length} replies`);
}

async function refusesDeviceWithoutStandIns(ctx) {
  const refused = (opts) => ctx.launchDevice('ch2', opts).then(() => null, (err) => err.message);
  const bare = await refused(undefined);
  ctx.check(bare?.includes('provider stand-ins'), `a device with no stand-ins env is refused: ${bare}`);
  const handMade = await refused({ env: { CV_PROVIDER_STAND_INS: ctx.run.tmpRoot } });
  ctx.check(handMade?.includes('provider stand-ins'), `a hand-made env is refused: ${handMade}`);
  ctx.checkEqual(ctx.liveDevices().length, 0, 'no device was started');
  ctx.step('devices without the stand-ins env were refused before they started');
}

const PENDING = [
  ['tool-call-asks', "A Claude chat's tool call asks the user, and the answer is applied", 'needs every Claude tool call to ask the user'],
  ['restart-shows-paused', 'After a restart a chat that was running shows as paused with a note, and nothing resumes until Continue', 'needs restart recovery'],
  ['codex-saved-across-restart', 'A Codex chat survives quit and reopen on the same conversation', 'needs Codex chats saved and resumed'],
  ['rewind-branch', 'Rewind on an own message goes back, returns the old text to the box and keeps the rewound part behind a marker', 'needs rewind for Claude chats'],
  ['lock-vault-in-use', 'Locking a vault a chat uses warns, closes its sessions and pauses the chat; reopening it lets the chat carry on', 'needs locking a vault that chats are using'],
];

export default {
  id: 'chats',
  title: 'Native Claude and Codex chats on the provider stand-ins',
  scenarios: [
    {
      id: 'provider-check-on-stand-ins',
      title: 'Settings, AI shows each provider\'s program, version and sign-in method, and every program start reaches a stand-in',
      needsBackend: false,
      run: onProviderStandIns(providerCheckOnStandIns),
    },
    {
      id: 'send-and-reply',
      title: 'A sent message gets a streamed reply in the chat, the first tab in the middle pane',
      needsBackend: false,
      run: onProviderStandIns(sendAndReply),
    },
    {
      id: 'codex-reply',
      title: 'A Codex chat in the Chat tab replies, streamed in parts, with Conduit\'s settings and tools',
      needsBackend: false,
      run: onProviderStandIns(codexReply),
    },
    {
      id: 'saved-across-restart',
      title: 'Send, quit and reopen: the chat is there, saved encrypted and read with no password',
      needsBackend: false,
      run: onProviderStandIns(savedAcrossRestart),
    },
    {
      id: 'refuses-device-without-stand-ins',
      title: 'A chat scenario cannot start a device without the provider stand-ins',
      needsBackend: false,
      run: onProviderStandIns(refusesDeviceWithoutStandIns),
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
