// Native Claude and Codex chats, run on the provider stand-ins. Every scenario is wrapped in
// onProviderStandIns: a device launched without the stand-ins env fails the scenario before it starts,
// so no scenario ever runs the owner's real Claude Code or Codex or uses their plan. The runnable
// scenarios prove that plumbing; the chat checks are pending until the changes that build chats
// replace them with runs.

import fs from 'node:fs';
import path from 'node:path';
import { onProviderStandIns } from '../lib/chat-guard.mjs';
import { vaultAt } from '../lib/scenario-helpers.mjs';
import { cancelSettings, openSettings, saveSettings } from '../lib/settings-flows.mjs';
import { restartDevice } from '../lib/trust-flows.mjs';
import { deviceAgentHelper, startServerWithoutNode } from '../lib/mcp.mjs';
import { setCheckbox, selectChatMode } from '../lib/ui-forms.mjs';
import { pendingQuestions } from '../lib/approval-flows.mjs';
import { headerFitsNarrowPane } from '../lib/chat-header-scenario.mjs';
import { chooseEffort, chooseModel, effortState, modelState, pickerButton, pickerMenu } from '../lib/chat-picker.mjs';
import { dialogSurvivesResize } from '../lib/chat-list-resize-scenario.mjs';
import { windowNeverSlides } from '../lib/window-clamp-scenario.mjs';
import { agentOpenedSessionStaysInChat } from '../lib/stay-in-chat-scenario.mjs';
import { chatOpenedSessionsStayInChat } from '../lib/chat-own-sessions-scenario.mjs';
import { WRAP_WIDTHS, measureTranscript } from '../lib/chat-wrap.mjs';
import { chatsNamedAfterFirstMessage } from '../lib/chat-names-scenario.mjs';
import { chatStaysFast } from '../lib/chat-stays-fast-scenario.mjs';
import { changeWaiting, lockHoldsWaiting, maybeReadStaysBehind, sendNowOne, stopHoldsWaiting, waitingKeptAfterKill, waitingKeptAfterQuit, waitingReadMidReply } from '../lib/chat-waiting-scenarios.mjs';

const PASSWORD = 'verify-chats-password-1';
const PROVIDER_ROW = (program) => `[data-cv-settings] [data-cv-provider="${program}"]`;

const startLine = (s) => `${s.program} ${s.args.join(' ')}`;

function rowText(device, program) {
  // textContent: the version and path sit in a closed Details fold.
  return device.page.evaluate((css) => document.querySelector(css)?.textContent ?? null, PROVIDER_ROW(program));
}

/**
 * Settings, Chats and agents shows where each provider program is, its version against the tested one and, on
 * request, how it is signed in. Finding the programs starts neither; every start went to a stand-in.
 */
async function providerCheckOnStandIns(ctx) {
  const { flows } = ctx;
  const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'], codex: ['account-read-chatgpt'] });
  const device = await ctx.launchDevice('ch1', { env: standIns.env });
  await flows.enterLocalMode(device);
  await flows.createVault(device, vaultAt(ctx, 'ch1'), PASSWORD);

  ctx.check((await ctx.providerSpawns(device)).every((s) => ['--version', 'auth status --json'].includes(s.args.join(' '))), 'before Settings, Chats and agents opens, the app only asked each program for its version, and Claude how it is signed in, which the empty chat does to warn before anything is typed');

  await openSettings(device, 'ai/agent');
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Not checked'), { label: 'the install check in Settings, Chats and agents' });
  const installed = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(installed.claude.startsWith('ClaudeNot checked') && installed.claude.includes('Version 2.1.335, tested'), `Claude shows its tested version: ${JSON.stringify(installed.claude)}`);
  ctx.check(installed.codex.startsWith('CodexNot checked') && installed.codex.includes('Version 0.173.0, tested'), `Codex shows its tested version: ${JSON.stringify(installed.codex)}`);
  const onOpening = new Set((await ctx.providerSpawns(device)).map(startLine));
  ctx.check(['claude --version', 'codex --version'].every((l) => onOpening.has(l)) && [...onOpening].every((l) => ['claude --version', 'codex --version', 'claude auth status --json'].includes(l)), `opening Settings, Chats and agents only asked each program its version: ${[...onOpening].join(' | ')}`);

  await ctx.ui.clickText(device, 'Check sign-in', { exact: true });
  await ctx.ui.waitFor(async () => (await rowText(device, 'codex'))?.includes('Signed in with ChatGPT plan'), { label: 'the sign-in check in Settings, Chats and agents' });
  const signedIn = { claude: await rowText(device, 'claude'), codex: await rowText(device, 'codex') };
  ctx.check(signedIn.claude.includes('Signed in with Claude subscription'), `Claude shows the Claude subscription: ${JSON.stringify(signedIn.claude)}`);
  ctx.check(!/<email>|<org id>|<organisation>|<user id>/.test(JSON.stringify(signedIn)), 'no email, organisation or user id is shown');
  ctx.check(signedIn.claude.includes('`claude auth login --console`') && signedIn.codex.includes('codex login --with-api-key'), 'each provider says how to use your own API key in its own program');
  await ctx.shot(device, 'settings-ai-providers');
  await cancelSettings(device);

  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['claude --version', 'claude auth status --json', 'codex --version', 'codex app-server'], 'every start the app made went to a stand-in');
  ctx.checkEqual(starts.filter((s) => s === 'codex app-server').length, 1, 'Codex was asked how it is signed in once, on request, and the empty chat never started it for that');
  ctx.check(starts.filter((s) => !s.endsWith('--version')).every((s) => ['claude auth status --json', 'codex app-server'].includes(s)), 'the only other starts were the sign-in questions');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`Settings, Chats and agents shows: ${signedIn.claude.split('\n').join(' | ')}; ${signedIn.codex.split('\n').join(' | ')}`);
}

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;

function chatState(device) {
  return device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    if (!root) return null;
    // A hidden part shown at its marker is not part of the chat the agent remembers.
    const shown = (sel) => [...root.querySelectorAll(sel)].filter((el) => !el.closest('[data-cv-chat-hidden]'));
    const texts = (sel) => shown(sel).map((el) => el.innerText.trim());
    // The reply's own text: thinking rows show only a label, which is not part of the reply.
    const replyText = (el) => {
      const thinking = [...el.querySelectorAll('[data-cv-chat-thinking]')];
      for (const row of thinking) row.style.display = 'none';
      const text = el.innerText.trim();
      for (const row of thinking) row.style.display = '';
      return text;
    };
    return {
      user: texts('[data-cv-chat-user]'),
      agent: shown('[data-cv-chat-agent]').map(replyText),
      notes: texts('[data-cv-chat-note]'),
      status: root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') ?? null,
      provider: root.querySelector('[data-cv-chat-provider]')?.innerText.trim() ?? null,
      leadingTabs: [...document.querySelectorAll('[data-tabbar] [data-cv-tab]')].slice(0, 2).map((t) => t.getAttribute('data-cv-tab')),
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
  const leading = (await chatState(device)).leadingTabs;
  ctx.check(leading[0] === '__chat__' || (leading[0] === '__home__' && leading[1] === '__chat__'), `the chat leads the middle pane's tabs, after Home when it is there (${leading.join(', ')})`);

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
  ctx.checkEqual((await pickerMenu(ctx, device))?.signIn, 'Signed in with Claude subscription', 'the chat names the sign-in method in its model menu');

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
  const [init] = standIns.claude.state().log.filter((l) => l.kind === 'init');
  await checkServerStartsWithoutNode(ctx, device, init?.mcpServers?.conduit, 'Claude');
  ctx.step(`the chat replied ${JSON.stringify(state.agent)} from one Claude process`);
}

/** The tool server the app gave the provider is the agent helper, and starts on a computer with no Node.js. */
async function checkServerStartsWithoutNode(ctx, device, server, provider) {
  ctx.checkEqual(server?.command, deviceAgentHelper(device), `${provider} was told to start Conduit's tools with the agent helper`);
  const tools = await startServerWithoutNode(device, server);
  ctx.check(tools > 0, `the tool server ${provider} was given started with no Node.js on PATH and listed ${tools} tools`);
}

const CODEX_PROMPT = 'SAY slow150 Hello from the stand-in model, streamed in parts.';
const CODEX_REPLY = 'Hello from the stand-in model, streamed in parts. ';
/** The first message of the chats that wait on an echo question in the restart-mid-approval recording. */
const ECHO = 'Call echo with survives?';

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
  ctx.checkEqual(state.provider, 'Codex', 'the model button names Codex');
  ctx.checkEqual(state.user, [CODEX_PROMPT], 'the message shows in the chat');
  ctx.checkEqual(state.agent, [CODEX_REPLY.trim()], 'the reply shows in the chat, as a Claude reply does');
  ctx.checkEqual(state.notes, [], 'no error or note in the chat');

  const events = (await ctx.ui.mainEval(device, () => globalThis.__cvChatEvents, undefined, { label: 'read the chat events' })).map((e) => e.event);
  const deltas = events.filter((e) => e.type === 'text_delta').map((e) => e.text);
  ctx.check(deltas.length > 1, `the reply arrived in ${deltas.length} parts`);
  ctx.checkEqual(deltas.join(''), CODEX_REPLY, 'the reply reads in order');
  // The models Codex lists arrive on their own, whenever its app-server answers; they are not part of the reply.
  ctx.checkEqual(events.filter((e) => e.type !== 'model').at(-1), { type: 'turn_ended', outcome: 'done' }, 'the reply ended');
  ctx.checkEqual(events.filter((e) => e.type === 'model').map((e) => e.choices.map((c) => c.value)), [['gpt-6-luna', 'gpt-6.1-sol']], 'the chat was told the models Codex lists, once');

  const [start] = standIns.codex.state().log.filter((e) => e.method === 'thread/start');
  ctx.checkEqual(
    { reviewer: start.params.approvalsReviewer, sandbox: start.params.sandbox, shell: start.params.config['features.shell_tool'], users: start.params.config['mcp_servers.conduit.enabled'] },
    { reviewer: 'user', sandbox: 'read-only', shell: false, users: false },
    'the chat asked the user about approvals, stayed read-only, had no shell and the user\'s own conduit server off',
  );
  const own = start.params.config['mcp_servers.conduit_app'];
  ctx.checkEqual({ timeout: own?.tool_timeout_sec, token: own?.env?.CONDUIT_AGENT_TOKEN }, { timeout: 3600, token: '<set>' }, 'Conduit\'s own tools were attached with a session token and a set tool timeout');
  ctx.check(/[\\/]codex-chat$/.test(start.params.cwd), `the chat ran in Conduit's own folder: ${start.params.cwd}`);
  await checkServerStartsWithoutNode(ctx, device, own, 'Codex');

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  await ctx.ui.waitForText(device, 'Chat with Codex');
  const starts = (await ctx.providerSpawns(device)).map(startLine);
  ctx.checkEqual([...new Set(starts)].sort(), ['codex --version', 'codex app-server'], 'every start the app made went to the Codex stand-in');
  ctx.checkEqual(starts.filter((s) => s === 'codex app-server').length, 1, 'one app-server served the chat');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`a Codex chat replied in the Chat tab: ${JSON.stringify(deltas.join(''))}`);
}

const QUESTION_CARD = `${CHAT} [data-cv-chat-question]`;

function questionCard(device) {
  return device.page.evaluate((sel) => {
    const card = document.querySelector(sel);
    return card ? { text: card.innerText, label: card.getAttribute('aria-label') } : null;
  }, QUESTION_CARD);
}

function toolStatuses(device) {
  return device.page.evaluate((chat) => [...document.querySelectorAll(`${chat} [data-cv-chat-tool]`)].map((el) => el.getAttribute('data-cv-chat-tool')), CHAT);
}

function toolAnswers(device) {
  return device.page.evaluate((chat) => [...document.querySelectorAll(`${chat} [data-cv-chat-tool-answer], ${chat} [data-cv-chat-tool-answer-note]`)].map((el) => el.textContent.trim()), CHAT);
}

function toolOutputs(device) {
  return device.page.evaluate((chat) => [...document.querySelectorAll(`${chat} [data-cv-chat-tool] pre`)].map((el) => el.textContent.trim()), CHAT);
}

/** Sends a message, then waits for the agent's question to show as a card in the chat. */
async function sendAndWaitForQuestion(ctx, device, text) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
  return ctx.ui.waitFor(() => questionCard(device), { label: 'the question card in the chat' });
}

async function waitForReply(ctx, device, replies) {
  await ctx.ui.waitFor(async () => {
    const s = await chatState(device);
    return s?.agent.length === replies && s.status === 'ready' && (await questionCard(device)) === null;
  }, { label: `reply ${replies} in the chat` });
}

/**
 * Each tool call of a Claude chat asks in the chat, naming the vault; nothing runs before the answer.
 * Once lets the call run; Deny with a note reaches the agent as its tool result. The approval dialog
 * for external agents never opens for a chat's question.
 */
async function toolCallAsks(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['ask-allow-deny'] });
  const device = await openChatTab(ctx, 'ch7', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');

  const first = await sendAndWaitForQuestion(ctx, device, 'Call echo with hello.');
  ctx.checkEqual(first.label, 'Approval request, always asks', 'a tool Conduit does not know asks as an always-ask action');
  ctx.check(first.text.includes('Use echo?') && /Vault\s+Vault/.test(first.text) && first.text.includes('hello'), `the card names the tool, the vault and what it would do: ${JSON.stringify(first.text)}`);
  ctx.checkEqual((await chatState(device)).status, 'needs-you', 'the chat header says it needs you');
  ctx.checkEqual(await toolStatuses(device), ['asking'], "the call has not run: its row is open into the question while it waits");
  ctx.check((await device.page.$('[role="dialog"]')) === null, 'the external agent dialog did not open');
  await ctx.shot(device, 'chat-question-waiting');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  await waitForReply(ctx, device, 1);
  ctx.checkEqual(await toolOutputs(device), ['echo: hello'], 'Once let the call run');
  ctx.checkEqual(await toolAnswers(device), ['You allowed it here'], 'the row folds back saying who allowed it');

  await sendAndWaitForQuestion(ctx, device, 'Call echo with world.');
  await ctx.ui.clickText(device, 'Deny', { exact: true, selector: `${QUESTION_CARD} button` });
  await ctx.ui.typeInto(device, `${QUESTION_CARD} input[aria-label="Note for the agent"]`, 'do not echo that');
  await ctx.shot(device, 'chat-question-deny-note');
  await ctx.ui.clickText(device, 'Deny with this note', { exact: true, selector: `${QUESTION_CARD} button` });
  await waitForReply(ctx, device, 2);
  const outputs = await toolOutputs(device);
  ctx.check(outputs[1]?.includes('Their note: do not echo that.'), `the note reached the agent as its tool result: ${JSON.stringify(outputs[1])}`);
  ctx.checkEqual(await toolAnswers(device), ['You allowed it here', 'You denied it here', 'Your note: do not echo that'], 'the denied row says who denied it, with the note');
  await ctx.shot(device, 'chat-question-answered');

  const answers = standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
  ctx.checkEqual(answers, ['allow', 'deny'], 'Claude got Once as allow and Deny as deny');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step(`a tool call asked in the chat; Once ran it, Deny reached the agent: ${JSON.stringify(outputs[1])}`);
}

/**
 * A new chat picks its model before the first message from the model button in the message box; a
 * started Claude chat offers the models its own Claude Code listed and changes model between replies
 * in the same process. A started chat keeps its provider: its menu lists no other provider and its header
 * has no Continue in. A new Codex chat offers the models Codex lists and sends a changed model with its next turn.
 * Each change shows a note in the chat.
 */
async function modelPerChat(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'], codex: ['resume-part1'], codexUserMcpServers: ['conduit'] });
  const device = await openChatTab(ctx, 'ch5', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  ctx.checkEqual(await modelState(ctx, device), { value: '', options: ['', 'opus', 'sonnet', 'haiku'], disabled: false }, 'a new Claude chat offers Claude Code\'s model names before its first message');
  ctx.checkEqual((await modelState(ctx, device, 'codex'))?.options, ['', 'gpt-6-luna', 'gpt-6.1-sol'], 'the same menu lists Codex and its models');

  await chooseModel(ctx, device, 'codex', '');
  await ctx.ui.waitForText(device, 'Chat with Codex');
  ctx.checkEqual((await pickerButton(device))?.provider, 'Codex', 'a Codex model picked in a new chat switches it to Codex');
  await chooseModel(ctx, device, 'claude', '');
  await ctx.ui.waitForText(device, 'Chat with Claude');
  ctx.checkEqual((await modelState(ctx, device))?.options, ['', 'opus', 'sonnet', 'haiku'], 'and back to Claude');
  await ctx.shot(device, 'chat-model-menu-new');

  await sendInChat(ctx, device, 'Remember the word APPLE. Reply ok.', 1);
  await ctx.ui.waitFor(async () => (await modelState(ctx, device))?.options.includes('claude-haiku-5-5') === true, { label: 'the model list of the Claude chat' });
  ctx.checkEqual(await modelState(ctx, device), { value: '', options: ['', 'claude-haiku-5-5'], disabled: false }, 'the chat offers the default and the model its Claude Code listed');
  await chooseModel(ctx, device, 'claude', 'claude-haiku-5-5');
  await ctx.ui.waitFor(() => standIns.claude.state().log.some((l) => l.kind === 'control' && l.subtype === 'set_model'), { label: 'the model change reaching Claude Code' });
  await sendInChat(ctx, device, 'Remember the word BANANA. Reply ok.', 2);
  ctx.checkEqual((await modelState(ctx, device))?.value, 'claude-haiku-5-5', 'the chat shows the model it changed to');
  const switched = (await chatState(device)).notes.filter((n) => n.startsWith('Switched to '));
  ctx.checkEqual(switched.length, 1, `the chat noted the switch once: ${JSON.stringify(switched)}`);
  await ctx.shot(device, 'claude-model-changed');
  ctx.checkEqual(standIns.claude.state().log.filter((l) => l.kind === 'launch').length, 1, 'the model changed in the same Claude process');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');

  ctx.checkEqual((await pickerMenu(ctx, device))?.codex?.options, [], 'a started Claude chat lists no Codex models: a chat keeps its provider');
  const continueIn = await device.page.evaluate(
    (chat) => [...document.querySelectorAll(`${chat} [data-cv-chat-header] button`)].filter((b) => /^Continue in/.test(b.getAttribute('aria-label') ?? b.textContent ?? '')).length,
    CHAT,
  );
  ctx.checkEqual(continueIn, 0, 'and its header offers no Continue in');
  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  await chooseModel(ctx, device, 'codex', 'gpt-6-luna');
  await ctx.ui.waitForText(device, 'Chat with Codex');
  ctx.checkEqual(await modelState(ctx, device), { value: 'gpt-6-luna', options: ['', 'gpt-6-luna', 'gpt-6.1-sol'], disabled: false }, 'the new Codex chat is on the model picked, with the tested models offered');
  await sendInChat(ctx, device, 'SAY first answer', 1);
  const [start] = standIns.codex.state().log.filter((e) => e.method === 'thread/start');
  ctx.checkEqual(start?.params.model, 'gpt-6-luna', 'the Codex thread started on the chosen model');
  const turns = () => standIns.codex.state().log.filter((e) => e.method === 'turn/start');
  const told = turns()[0]?.params.input?.[0]?.text ?? '';
  ctx.check(!told.includes('carries on from') && !told.includes('<summary>') && told.endsWith('SAY first answer'), `the first Codex message carries nothing of the Claude chat: ${JSON.stringify(told.slice(0, 160))}`);

  await ctx.ui.waitFor(async () => (await modelState(ctx, device))?.options.includes('gpt-6.1-sol') === true, { label: 'the models Codex listed' });
  ctx.checkEqual(await modelState(ctx, device), { value: 'gpt-6-luna', options: ['gpt-6-luna', 'gpt-6.1-sol'], disabled: false }, 'the started Codex chat offers the models Codex lists, with no note that it keeps its model');
  ctx.checkEqual((await pickerMenu(ctx, device))?.codex?.note ?? null, null, 'the Codex group has no keeps-its-model note');
  await chooseModel(ctx, device, 'codex', 'gpt-6.1-sol');
  await ctx.ui.waitFor(async () => (await chatState(device)).notes.includes('Switched to gpt-6.1-sol'), { label: 'the switch note in the Codex chat' });
  await sendInChat(ctx, device, 'SAY second answer', 2);
  ctx.checkEqual(turns().map((e) => e.params.model ?? null), [null, 'gpt-6.1-sol'], 'the changed model went with the next turn, and none went before it');
  ctx.checkEqual((await modelState(ctx, device))?.value, 'gpt-6.1-sol', 'the Codex chat shows the model it changed to');
  await ctx.shot(device, 'codex-model-switched');
  ctx.checkEqual(standIns.codex.state().log.filter((e) => e.method === 'model/list').length > 0, true, 'Codex was asked for its models');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('a Claude chat changed model mid-chat and kept its provider; a new Codex chat started on the model picked and changed model mid-chat');
}

const EFFORT_LEVELS = ['low', 'medium', 'high', 'xhigh', 'max'];

/** The value of `flag` (`--flag value` or `--flag=value`) on the command line of the stand-in's first launch; null when the flag is not there. */
function launchFlag(standIn, flag) {
  const [launch] = standIn.state().log.filter((l) => l.kind === 'launch');
  const args = launch?.args ?? [];
  const at = args.findIndex((a) => a === flag || a.startsWith(`${flag}=`));
  if (at === -1) return null;
  return args[at].includes('=') ? args[at].slice(flag.length + 1) : args[at + 1];
}

/**
 * The effort of a chat is picked beside the model before the first message and changes between replies.
 * A Claude chat starts Claude Code with `--effort` and changes it in the same process; a Codex chat opens
 * its thread at the effort and sends a change with the next turn; a saved chat shows its last effort after a restart.
 */
async function effortPerChat(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'], codex: ['resume-part1'], codexUserMcpServers: ['conduit'] });
  const device = await openChatTab(ctx, 'ch32', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  ctx.checkEqual(await effortState(ctx, device), { value: '', options: ['', ...EFFORT_LEVELS], disabled: false }, 'a new Claude chat offers Claude Code\'s own default and every level');
  await chooseEffort(ctx, device, 'high');
  ctx.checkEqual((await pickerButton(device))?.text, 'Claude · Default · High', 'the model button shows the effort picked');
  await ctx.shot(device, 'chat-effort-picked');
  await sendInChat(ctx, device, APPLE, 1);
  ctx.checkEqual(launchFlag(standIns.claude, '--effort'), 'high', 'Claude Code was started at the effort picked before the first message');
  ctx.checkEqual((await effortState(ctx, device))?.value, 'high', 'the started chat shows the effort it runs at');
  ctx.check((await effortState(ctx, device))?.disabled === false, 'a started Claude chat can change its effort between replies');

  await chooseEffort(ctx, device, 'max');
  await ctx.ui.waitFor(() => standIns.claude.state().log.some((l) => l.kind === 'control' && l.subtype === 'apply_flag_settings'), { label: 'the effort change reaching Claude Code' });
  const changes = standIns.claude.state().log.filter((l) => l.kind === 'control' && l.subtype === 'apply_flag_settings').map((l) => l.settings);
  ctx.checkEqual(changes, [{ effortLevel: 'max' }], 'Claude Code was told the new effort');
  await sendInChat(ctx, device, BANANA, 2);
  ctx.checkEqual((await effortState(ctx, device))?.value, 'max', 'the chat shows the effort it changed to');
  ctx.checkEqual(standIns.claude.state().log.filter((l) => l.kind === 'launch').length, 1, 'the effort changed in the same Claude process');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch32'), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.agent.length === 2, { label: 'the saved chat in the Chat tab' });
  ctx.checkEqual(await effortState(ctx, restarted), { value: 'max', options: ['', ...EFFORT_LEVELS], disabled: true }, 'after a restart the saved chat shows the effort it last ran at, and cannot change it while it is not running');
  await ctx.shot(restarted, 'chat-effort-after-restart');
  const latest = await ctx.ui.invoke(restarted, 'chat_saved_latest');
  ctx.checkEqual(latest.chat?.events.filter((e) => e.type === 'effort').map((e) => e.current), ['high', 'max'], 'the saved chat holds each effort it ran at');
  ctx.checkEqual(latest.chat?.events.filter((e) => e.type === 'conversation').at(-1)?.effort, 'max', 'its conversation names the effort Continue resumes at');

  await ctx.ui.clickText(restarted, 'New chat', { exact: true, selector: `${LIST} button` });
  await ctx.ui.clickText(restarted, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(restarted, 'Chat with Codex');
  ctx.checkEqual(await effortState(ctx, restarted), { value: 'medium', options: EFFORT_LEVELS, disabled: false }, 'a new Codex chat runs on medium and offers no default of its own');
  await chooseEffort(ctx, restarted, 'xhigh');
  await sendInChat(ctx, restarted, 'SAY first answer', 1);
  await chooseEffort(ctx, restarted, 'low');
  await sendInChat(ctx, restarted, 'SAY second answer', 2);
  const log = standIns.codex.state().log;
  ctx.checkEqual(log.filter((e) => e.method === 'thread/start').map((e) => e.params.config.model_reasoning_effort), ['xhigh'], 'the Codex thread opened at the effort picked before the first message');
  ctx.checkEqual(log.filter((e) => e.method === 'turn/start').map((e) => e.params.effort ?? null), [null, 'low'], 'the changed effort went with the next turn, and none went before it');
  ctx.checkEqual((await effortState(ctx, restarted))?.value, 'low', 'the Codex chat shows the effort it changed to');
  await ctx.shot(restarted, 'codex-effort-changed');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('a Claude chat started at high and changed to max in one process, and came back after a restart; a Codex chat started at xhigh and changed to low');
}

const OPEN_MENU = 'body > div:not([aria-hidden="true"]) [data-cv-chat-model-menu]';
const NEW_CHAT_DEFAULT = (provider) => `[data-cv-settings] button[data-cv-chat-default="${provider}"]`;

/**
 * Settings, Chats and agents, New chats sets the model and effort a new Claude chat starts on, from the same menu as
 * the chat. They survive a quit and restart, the new chat shows them, and Claude Code starts on them.
 */
async function newChatDefaults(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await openChatTab(ctx, 'ch41', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await openSettings(device, 'ai/agent');
  await ctx.ui.clickSelector(device, NEW_CHAT_DEFAULT('claude'));
  await ctx.ui.clickSelector(device, `${OPEN_MENU} [data-cv-chat-model-option="sonnet"]`);
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, OPEN_MENU)), { label: 'the menu closing after the model' });
  await ctx.ui.clickSelector(device, NEW_CHAT_DEFAULT('claude'));
  await ctx.shot(device, 'settings-new-chat-menu');
  await ctx.ui.clickSelector(device, `${OPEN_MENU} [data-cv-chat-flyout="effort"]`);
  await ctx.ui.clickSelector(device, '[data-cv-chat-flyout-panel="effort"] [data-cv-chat-effort-option="high"]');
  await ctx.ui.waitFor(async () => !(await ctx.ui.exists(device, OPEN_MENU)), { label: 'the menu closing after the effort' });
  ctx.checkEqual(await device.page.evaluate((css) => document.querySelector(css)?.getAttribute('aria-label'), NEW_CHAT_DEFAULT('claude')), 'New Claude chats: Sonnet, effort High', 'Settings shows the model and effort picked');
  await ctx.shot(device, 'settings-new-chats');
  await saveSettings(device);
  await ctx.ui.waitFor(async () => (await pickerButton(device))?.model === 'sonnet', { label: 'the new chat shown taking the saved defaults' });

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch41'), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitForText(restarted, 'Chat with Claude');
  await ctx.ui.waitFor(async () => (await pickerButton(restarted))?.model === 'sonnet', { label: 'the defaults after a restart' });
  ctx.checkEqual(await pickerButton(restarted), { provider: 'Claude', model: 'sonnet', effort: 'high', text: 'Claude · Sonnet · High' }, 'after a restart a new chat starts on the saved model and effort');
  await ctx.shot(restarted, 'chat-new-on-defaults');
  await sendInChat(ctx, restarted, APPLE, 1);
  ctx.checkEqual([launchFlag(standIns.claude, '--model'), launchFlag(standIns.claude, '--effort')], ['sonnet', 'high'], 'Claude Code was started on the default model and effort');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.step('New chats defaults saved in Settings survived a restart and started Claude Code on Sonnet at high');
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
  const device = await openChatTab(ctx, 'ch6', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await sendInChat(ctx, device, 'Remember the word APPLE. Reply ok.', 1);
  await sendInChat(ctx, device, 'Remember the word BANANA. Reply ok.', 2);
  const before = await chatState(device);

  const files = savedFiles(device);
  ctx.checkEqual(files.map((f) => f.name.replace(/^[0-9a-f-]{36}/, '<chat>')).sort(), ['<chat>.chat', 'chats.key'], 'one chat file and its sealed key in the data folder');
  ctx.check(files.every((f) => !/APPLE|BANANA|user_message|Remember/.test(f.text)), 'no word of the chat is on disk in the clear');

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  const latest = await ctx.ui.invoke(restarted, 'chat_saved_latest');
  ctx.checkEqual(latest.status, 'saved', 'the saved chats open after the restart');
  ctx.checkEqual(latest.chat?.events.filter((e) => e.type === 'user_message').map((e) => e.text), before.user, 'the saved chat reads back with no vault open and no password asked');
  ctx.checkEqual(latest.chat?.live, false, 'the chat is not running after the restart');

  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch6'), PASSWORD, { expect: 'unlocked' });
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

/**
 * Settings, Chats and agents says Conduit keeps its copy of chat screenshots encrypted for 30 days, counts them, and offers
 * "Delete screenshots now".
 */
async function screenshotsInSettings(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'] });
  const device = await ctx.launchDevice('ch11', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch11'), PASSWORD);
  ctx.checkEqual(await ctx.ui.invoke(device, 'chat_screenshots_count'), { count: 0 }, 'no screenshots are saved yet');

  await openSettings(device, 'ai/agent');
  const row = '[data-cv-settings] [data-cv-chat-screenshots-setting]';
  await ctx.ui.waitFor(async () => (await device.page.evaluate((css) => document.querySelector(css)?.innerText ?? '', row)).includes('No screenshots saved'), { label: 'the screenshots row in Settings, Chats and agents' });
  const text = await device.page.evaluate(() => document.querySelector('[data-cv-settings]')?.innerText ?? '');
  ctx.check(text.includes('Screenshots in chats') && text.includes('Conduit keeps its copy encrypted for 30 days. Claude Code and Codex keep the screenshots in their own chat history'), 'Settings says how long Conduit keeps its encrypted copy of screenshots, and that the providers keep their own');
  const disabled = await device.page.evaluate((css) => [...document.querySelectorAll(`${css} button`)].find((b) => b.textContent?.includes('Delete screenshots now'))?.disabled ?? null, row);
  ctx.checkEqual(disabled, true, '"Delete screenshots now" waits until there is a screenshot');
  await device.page.evaluate((css) => document.querySelector(css)?.scrollIntoView({ block: 'center' }), row);
  await ctx.shot(device, 'settings-ai-screenshots');
  await cancelSettings(device);
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.step('Settings, Chats and agents shows how long screenshots are kept, none saved, and the delete control');
}

/**
 * A Codex chat is saved with its Codex thread: after a quit and a fresh start it shows ended with
 * Continue, which resumes the same thread on a new app-server with the full settings, and the next
 * message gets its reply there and is saved with the rest.
 */
async function codexSavedAcrossRestart(ctx) {
  const standIns = ctx.providerStandIns({ codex: ['resume-part1', 'resume-part2'], codexUserMcpServers: ['conduit'] });
  const device = await openChatTab(ctx, 'ch8', standIns);
  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Codex');
  await chooseModel(ctx, device, 'codex', 'gpt-6-luna');
  await sendInChat(ctx, device, 'SAY first answer', 1);
  await sendInChat(ctx, device, 'SAY second answer', 2);
  const before = await chatState(device);

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch8'), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.agent.length === 2, { label: 'the saved Codex chat in the Chat tab' });
  const reopened = await chatState(restarted);
  ctx.checkEqual({ user: reopened.user, agent: reopened.agent }, { user: before.user, agent: before.agent }, 'the Codex chat is there after the restart, from its saved file');
  ctx.checkEqual(reopened.status, 'ended', 'the chat shows it no longer runs');
  const shownModel = (await pickerButton(restarted))?.model ?? null;
  ctx.checkEqual(shownModel, 'gpt-6-luna', 'the saved Codex chat shows the model it started on, not the default');
  await ctx.shot(restarted, 'codex-chat-continue-offered');

  await ctx.ui.clickSelector(restarted, `${CHAT} [data-cv-chat-continue] button`);
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.status === 'ready', { label: 'the Codex chat open again' });
  await sendInChat(ctx, restarted, 'SAY third answer after resume', 3);
  const after = await chatState(restarted);
  ctx.checkEqual(after.agent, ['first answer', 'second answer', 'third answer after resume'], 'the reply after Continue joins the chat');
  ctx.checkEqual(after.notes, [], 'no error or note in the chat');
  await ctx.shot(restarted, 'codex-chat-continued');

  const log = standIns.codex.state().log;
  const [start] = log.filter((e) => e.method === 'thread/start');
  const [resume] = log.filter((e) => e.method === 'thread/resume');
  ctx.check(resume !== undefined, 'the app resumed the Codex thread');
  ctx.checkEqual(
    { excludeTurns: resume?.params.excludeTurns, reviewer: resume?.params.approvalsReviewer, sandbox: resume?.params.sandbox, users: resume?.params.config['mcp_servers.conduit.enabled'], timeout: resume?.params.config['mcp_servers.conduit_app']?.tool_timeout_sec },
    { excludeTurns: true, reviewer: 'user', sandbox: 'read-only', users: false, timeout: 3600 },
    'the resume sent the full settings again and left the history with Codex',
  );
  const threads = new Set(log.filter((e) => e.method === 'turn/start').map((e) => e.params.threadId));
  ctx.checkEqual([...threads], [resume?.params.threadId], 'every message went to the one Codex thread');
  ctx.check(start !== undefined, 'the chat started its thread before the restart');
  const latest = await ctx.ui.invoke(restarted, 'chat_saved_latest');
  ctx.checkEqual(latest.chat?.events.filter((e) => e.type === 'user_message').map((e) => e.text), [...before.user, 'SAY third answer after resume'], 'the saved chat holds every message, before and after the restart');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`a Codex chat continued on its thread after a restart: ${JSON.stringify(after.agent)}`);
}

const CLAUDE_THOUGHT = 'The user asks me to remember a word. I will keep APPLE in mind and reply ok.';
// The reasoning summary is markdown: its bold heading shows as bold, without the asterisks.
const CODEX_THOUGHT = 'Greeting the user\nThey asked for a hello in parts.\nI will stream it.';

/** The thinking rows of the chat the agent remembers: live or done, folded or open, their text, and whether each leads its reply. */
function thinkingRows(device) {
  return device.page.evaluate((chat) => [...document.querySelectorAll(`${chat} [data-cv-chat-agent] [data-cv-chat-thinking]`)]
    .filter((el) => !el.closest('[data-cv-chat-hidden]'))
    .map((el) => ({
      state: el.getAttribute('data-cv-chat-thinking'),
      label: el.querySelector('summary')?.innerText.trim() ?? el.innerText.trim(),
      open: el.tagName === 'DETAILS' ? el.open : null,
      text: el.querySelector('[data-cv-chat-thinking-text]')?.textContent ?? null,
      bold: el.querySelector('[data-cv-chat-thinking-text] strong')?.textContent ?? null,
      leads: el.parentElement?.firstElementChild === el,
    })), CHAT);
}

async function openThinking(ctx, device) {
  await ctx.ui.clickSelector(device, `${CHAT} [data-cv-chat-agent] details[data-cv-chat-thinking] summary`);
  await ctx.ui.waitFor(async () => (await thinkingRows(device))[0]?.open === true, { label: 'the thinking row open' });
}

/**
 * The agent's thinking shows in the chat where it happened, for Claude and Codex: a Thinking row ahead
 * of the reply, folded, which opens to the text the provider shared; the saved chat shows it the same
 * way after a restart.
 */
async function thinkingInline(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['thinking-text'], codex: ['codex-thinking'] });
  const device = await openChatTab(ctx, 'ch60', standIns);
  await recordChatEvents(ctx, device);

  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Codex');
  await sendInChat(ctx, device, CODEX_PROMPT, 1);
  ctx.checkEqual(await thinkingRows(device), [{ state: 'done', label: 'Thinking', open: false, text: CODEX_THOUGHT, bold: 'Greeting the user', leads: true }], 'the Codex reply starts with a folded Thinking row holding its reasoning summary');
  ctx.checkEqual((await chatState(device)).agent, [CODEX_REPLY.trim()], 'the reply text is the reply alone');
  await openThinking(ctx, device);
  await ctx.shot(device, 'chat-thinking-codex-open');

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  await ctx.ui.clickText(device, 'Claude', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await sendInChat(ctx, device, 'Remember the word APPLE. Reply ok.', 1);
  ctx.checkEqual(await thinkingRows(device), [{ state: 'done', label: 'Thinking', open: false, text: CLAUDE_THOUGHT, bold: null, leads: true }], 'the Claude reply starts with a folded Thinking row holding the thinking Claude Code shared');
  ctx.checkEqual((await chatState(device)).agent, ['ok'], 'the reply text is the reply alone');
  await ctx.shot(device, 'chat-thinking-claude-folded');

  const events = (await ctx.ui.mainEval(device, () => globalThis.__cvChatEvents, undefined, { label: 'read the chat events' })).map((e) => e.event);
  ctx.check(events.filter((e) => e.type === 'thinking_delta').length > 2, 'the thinking text reached the window in parts, as it streamed');

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  const latest = await ctx.ui.invoke(restarted, 'chat_saved_latest');
  ctx.checkEqual(latest.chat?.events.filter((e) => e.type === 'thinking_delta').map((e) => e.text), [CLAUDE_THOUGHT], 'the saved chat holds the thinking text whole');
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch60'), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.agent.length === 1, { label: 'the saved chat in the Chat tab' });
  ctx.checkEqual(await thinkingRows(restarted), [{ state: 'done', label: 'Thinking', open: false, text: CLAUDE_THOUGHT, bold: null, leads: true }], 'after a restart the saved chat shows the same Thinking row');
  await openThinking(ctx, restarted);
  await ctx.shot(restarted, 'chat-thinking-after-restart');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude chat matched the recording');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex chat matched the recording');
  ctx.step('Claude and Codex replies each start with a folded Thinking row that opens to the thinking text, live and after a restart');
}

const WIDE_LINK = 'https://192.168.50.202:5000/api/events?camera=front_door&label=person&has_clip=1&include_thumbnails=0&limit=500&after=1733961600&before=1734048000&sort=desc';

/**
 * A reply with a wide table, nested lists, long inline code, a long link and a long command in a code
 * block wraps inside the chat's column as the pane narrows: the chat never scrolls sideways, and only
 * the table and the code block scroll, each in its own box.
 */
async function replyWrapsInPane(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['wide-reply'] });
  const device = await openChatTab(ctx, 'ch70', standIns);
  await sendInChat(ctx, device, `Check the containers and the frigate link ${WIDE_LINK}`, 1);
  ctx.check(await device.page.evaluate(() => document.querySelector('[data-cv-chat-agent] table') !== null), 'the reply shows its table');

  const seen = [];
  for (const width of WRAP_WIDTHS) {
    const m = await measureTranscript(device, width);
    seen.push(`${width}px (column ${m.columnWidth}px)`);
    ctx.check(m.scrollWidth <= m.clientWidth + 1, `at ${width}px the chat does not scroll sideways: ${JSON.stringify(m)}`);
    ctx.checkEqual(m.outside, [], `at ${width}px nothing in the chat reaches past its column outside a box that scrolls on its own`);
    ctx.check(m.tableBoxScrolls === true, `at ${width}px the table sits in its own sideways-scrolling box`);
    ctx.check(m.codeScrolls === 'auto', `at ${width}px the code block scrolls in its own box: ${m.codeScrolls}`);
    if (width === WRAP_WIDTHS[0]) await ctx.shot(device, 'chat-wraps-narrow');
  }
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step(`the reply wraps inside the chat's column at every width: ${seen.join(', ')}`);
}

const LIST = '[data-cv-chat-list]';
const ROW = (chatId) => `${LIST} [data-cv-chat-entry="${chatId}"]`;

/** The chat list as shown: each group with its rows' ids, titles and what they are doing. */
function chatList(device) {
  return device.page.evaluate((list) => [...document.querySelectorAll(`${list} [data-cv-chat-group]`)].map((g) => ({
    group: g.getAttribute('data-cv-chat-group'),
    rows: [...g.querySelectorAll('[data-cv-chat-entry]')].map((r) => ({
      id: r.getAttribute('data-cv-chat-entry'),
      title: r.querySelector('[data-cv-chat-title]')?.innerText ?? null,
      activity: r.getAttribute('data-cv-chat-activity'),
      open: r.hasAttribute('data-cv-chat-open'),
    })),
  })), LIST);
}

/** The name of a chat whose first message is `prompt`: the message without its closing punctuation. */
const titleOf = (prompt) => prompt.replace(/[\s.,;:!?…]+$/, '') || prompt;

/** How many lines of `text` are exactly `name`. */
const namedLines = (text, name) => text.split('\n').filter((line) => line.trim() === name).length;

/** The list row of the chat whose first message is `prompt`. */
async function rowOf(device, prompt) {
  const title = titleOf(prompt);
  return (await chatList(device)).flatMap((g) => g.rows.map((r) => ({ ...r, group: g.group }))).find((r) => r.title === title) ?? null;
}

const mainNow = (ctx, device) => ctx.ui.mainEval(device, () => Date.now(), undefined, { label: 'read the main clock' });

/** Like recordChatEvents, with the time each event reached the window. */
function recordTimedChatEvents(ctx, device) {
  return ctx.ui.mainEval(device, (electron) => {
    const contents = electron.BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    globalThis.__cvTimedChatEvents = [];
    contents.send = (channel, ...args) => {
      if (channel === 'chat:event') globalThis.__cvTimedChatEvents.push({ at: Date.now(), ...args[0] });
      return send(channel, ...args);
    };
  }, undefined, { label: 'record the chat events with their times' });
}

const APPLE = 'Remember the word APPLE. Reply ok.';
const BANANA = 'Remember the word BANANA. Reply ok.';

/**
 * Two chats at once: a Codex chat keeps streaming its reply while the user opens a Claude chat from
 * the list; switching between them keeps both, each with its own words, the Claude chat on its one
 * process. The list groups them, pins one and finds a chat by a word in it.
 */
async function twoChatsAtOnce(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'], codex: ['stream-reply'], codexHoldReply: true });
  const device = await openChatTab(ctx, 'ch9', standIns);
  await recordTimedChatEvents(ctx, device);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await setTheme(ctx, device, 'dark');
  await sendInChat(ctx, device, APPLE, 1);
  const claude = await ctx.ui.waitFor(() => rowOf(device, APPLE), { label: 'the Claude chat in the list' });
  ctx.checkEqual({ group: claude.group, open: claude.open }, { group: 'today', open: true }, 'the Claude chat is listed under Today, marked open');

  await ctx.ui.clickText(device, 'New chat', { exact: true, selector: `${LIST} button` });
  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Codex');
  await ctx.ui.typeInto(device, MESSAGE_BOX, CODEX_PROMPT);
  await ctx.ui.clickSelector(device, SEND);
  const codex = await ctx.ui.waitFor(async () => {
    const row = await rowOf(device, CODEX_PROMPT);
    return row?.group === 'working' ? row : null;
  }, { label: 'the Codex chat in Working now' });
  ctx.checkEqual(codex.activity, 'running', 'the Codex chat shows as running in Working now');

  await ctx.ui.clickSelector(device, `${ROW(claude.id)} button[data-cv-chat-row]`);
  await ctx.ui.waitFor(async () => (await chatState(device))?.user.includes(APPLE), { label: 'the Claude chat open again' });
  const switchedAt = await mainNow(ctx, device);
  await ctx.shot(device, 'two-chats-one-running-dark');
  const whileAway = await chatState(device);
  ctx.checkEqual({ user: whileAway.user, agent: whileAway.agent }, { user: [APPLE], agent: ['ok'] }, 'the Claude chat shows its own words while the Codex chat runs');
  ctx.checkEqual((await rowOf(device, CODEX_PROMPT))?.activity, 'running', 'the Codex chat is still running while the Claude chat is open');

  standIns.codex.release();
  await ctx.ui.waitFor(async () => (await rowOf(device, CODEX_PROMPT))?.activity === 'idle', { label: 'the Codex reply ends while the Claude chat is open' });
  const events = await ctx.ui.mainEval(device, () => globalThis.__cvTimedChatEvents, undefined, { label: 'read the timed chat events' });
  const codexEvents = events.filter((e) => e.chatId === codex.id);
  const lateDeltas = codexEvents.filter((e) => e.event.type === 'text_delta' && e.at > switchedAt);
  ctx.check(lateDeltas.length > 0, `the Codex reply kept streaming after the Claude chat was opened (${lateDeltas.length} parts)`);
  ctx.checkEqual(codexEvents.at(-1)?.event, { type: 'turn_ended', outcome: 'done' }, 'the Codex reply ended out of sight');
  ctx.checkEqual((await chatState(device)).agent, ['ok'], 'nothing of the Codex reply reached the open Claude chat');

  await ctx.ui.clickSelector(device, `${ROW(codex.id)} button[data-cv-chat-row]`);
  await ctx.ui.waitFor(async () => (await chatState(device))?.provider === 'Codex', { label: 'the Codex chat open again' });
  const codexShown = await chatState(device);
  ctx.checkEqual({ user: codexShown.user, agent: codexShown.agent }, { user: [CODEX_PROMPT], agent: [CODEX_REPLY.trim()] }, 'the Codex chat shows the whole reply that streamed while away');

  await ctx.ui.clickSelector(device, `${ROW(claude.id)} button[data-cv-chat-row]`);
  await ctx.ui.waitFor(async () => (await chatState(device))?.user.includes(APPLE), { label: 'the Claude chat open a third time' });
  await sendInChat(ctx, device, BANANA, 2);
  ctx.checkEqual((await chatState(device)).agent, ['ok', 'ok'], 'the Claude chat takes the next message after the switches');
  ctx.checkEqual(standIns.claude.state().log.filter((l) => l.kind === 'launch').length, 1, 'one Claude process served the chat through every switch');

  await ctx.ui.clickSelector(device, `${ROW(claude.id)} button[aria-label="Pin"]`);
  await ctx.ui.waitFor(async () => (await rowOf(device, APPLE))?.group === 'pinned', { label: 'the Claude chat pinned' });
  await ctx.ui.typeInto(device, `${LIST} input[aria-label="Search chats"]`, 'banana');
  await ctx.ui.waitFor(async () => {
    const rows = (await chatList(device)).flatMap((g) => g.rows.map((r) => r.id));
    return rows.length === 1 && rows[0] === claude.id;
  }, { label: 'search finds the chat by a word in it' });
  await ctx.ui.typeInto(device, `${LIST} input[aria-label="Search chats"]`, '');
  await setTheme(ctx, device, 'light');
  await ctx.shot(device, 'two-chats-light');
  const groups = (await chatList(device)).map((g) => [g.group, g.rows.map((r) => r.title)]);
  ctx.checkEqual(groups, [['pinned', [titleOf(APPLE)]], ['today', [titleOf(CODEX_PROMPT)]]], 'the list shows the pinned Claude chat above the Codex chat of today');

  await ctx.ui.clickSelector(device, `${ROW(codex.id)} button[aria-label="Archive"]`);
  await ctx.ui.waitFor(async () => (await rowOf(device, CODEX_PROMPT)) === null, { label: 'the Codex chat put away in Archived' });
  await ctx.ui.clickSelector(device, `${LIST} [data-cv-chat-archived-toggle]`);
  await ctx.ui.waitFor(async () => (await rowOf(device, CODEX_PROMPT))?.group === 'archived', { label: 'the Archived group open' });
  await setTheme(ctx, device, 'dark');
  await ctx.ui.clickSelector(device, `${ROW(claude.id)} button[aria-label="More"]`);
  await ctx.ui.waitForText(device, 'Rename');
  await ctx.shot(device, 'chat-list-archived-and-menu-dark');
  await ctx.ui.pressKey(device, 'Escape');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step(`two chats ran side by side; ${lateDeltas.length} Codex reply parts arrived while the Claude chat was open`);
}

const CHERRY = 'Remember the word CHERRY. Reply ok.';
const LIST_WORDS = 'List every word I asked you to remember, comma separated, nothing else.';
const DATE = 'Remember the word DATE. Reply ok.';
const DIALOG = '[role="dialog"]';
const MARKER = (how) => `${CHAT} [data-cv-chat-part="${how}"]`;

const textOf = (device, css) => device.page.evaluate((sel) => document.querySelector(sel)?.innerText ?? null, css);
const boxText = (device) => device.page.evaluate((sel) => document.querySelector(sel)?.value ?? null, MESSAGE_BOX);
const resumedIds = (standIns) => standIns.claude.state().log.filter((l) => l.kind === 'launch').map((l) => {
  const at = l.args.findIndex((a) => a === '--resume' || a.startsWith('--resume='));
  return at === -1 ? null : l.args[at].includes('=') ? l.args[at].split('=')[1] : l.args[at + 1];
});

/**
 * Rewind on your own message: the confirm step says what goes back and what stays done, the chat goes
 * back with your old text in the box, and the part rewound past waits behind a marker. The agent then
 * remembers only what came before (a fork of its session), and switching back resumes the original.
 */
async function rewindBranch(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind-switch-back'] });
  const device = await openChatTab(ctx, 'ch10', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  for (const [i, text] of [APPLE, BANANA, CHERRY].entries()) await sendInChat(ctx, device, text, i + 1);
  const original = standIns.claude.state().ids[0]['00000000-0000-4000-8000-000000000003'];

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="Message actions"]`, { index: 1 });
  await ctx.ui.clickText(device, 'Rewind to here', { exact: true, selector: '[role=menu] [role=menuitem]' });
  await ctx.ui.waitFor(async () => (await textOf(device, DIALOG))?.includes('kept as a hidden part'), { label: 'the rewind confirm step' });
  const confirm = await textOf(device, DIALOG);
  ctx.check(confirm.includes('Rewind to before this message?') && confirm.includes(BANANA), `the confirm step names the message: ${JSON.stringify(confirm)}`);
  ctx.check(confirm.includes('The agent forgets everything after this message') && confirm.includes('stays done'), 'the confirm step says the conversation goes back and what the agent did stays done');
  ctx.check(!confirm.includes('After this message it:'), 'the confirm step lists no actions (nothing, in this chat)');
  await setTheme(ctx, device, 'dark');
  await ctx.shot(device, 'rewind-confirm-dark');
  await ctx.ui.clickText(device, 'Rewind', { exact: true, selector: `${DIALOG} button` });

  await ctx.ui.waitFor(async () => (await textOf(device, MARKER('rewound'))) !== null, { label: 'the marker of the hidden part' });
  ctx.checkEqual(await boxText(device), BANANA, 'your old text is back in the box');
  const rewound = await chatState(device);
  ctx.checkEqual({ user: rewound.user, agent: rewound.agent }, { user: [APPLE], agent: ['ok'] }, 'the chat went back to before the message');
  ctx.check((await textOf(device, MARKER('rewound'))).includes('2 messages are hidden'), 'the marker says what is hidden');
  await ctx.shot(device, 'rewind-text-back-dark');

  await ctx.ui.typeInto(device, MESSAGE_BOX, '');
  await sendInChat(ctx, device, LIST_WORDS, 2);
  ctx.checkEqual((await chatState(device)).agent, ['ok', 'APPLE'], 'the agent remembers only what came before the rewind');
  const afterRewind = resumedIds(standIns);
  ctx.check(afterRewind.length === 2 && afterRewind[1] !== null && afterRewind[1] !== original, `the next message resumed a fork, not the original session: ${JSON.stringify(afterRewind)}`);

  await ctx.ui.clickText(device, 'Show hidden part', { exact: true, selector: `${MARKER('rewound')} button` });
  await ctx.ui.waitFor(async () => (await textOf(device, `${MARKER('rewound')} [data-cv-chat-hidden]`))?.includes(CHERRY), { label: 'the hidden part shown' });
  await setTheme(ctx, device, 'light');
  await ctx.shot(device, 'rewind-hidden-part-light');
  await ctx.ui.clickText(device, 'Switch back to this version', { exact: true, selector: `${MARKER('rewound')} button` });
  await ctx.ui.waitFor(async () => (await textOf(device, MARKER('switched_back'))) !== null, { label: 'switched back' });
  const back = await chatState(device);
  ctx.checkEqual(back.user, [APPLE, BANANA, CHERRY], 'switching back shows the hidden version again');
  ctx.check((await textOf(device, MARKER('switched_back'))).includes('1 message is hidden'), 'the version left is kept behind the marker');
  await sendInChat(ctx, device, DATE, 4);
  const afterSwitch = resumedIds(standIns);
  ctx.checkEqual(afterSwitch.length, 3, 'switching back started one more Claude process');
  ctx.checkEqual(afterSwitch[2], original, 'switching back resumed the original session as it was');
  await ctx.shot(device, 'rewind-switched-back-light');

  const saved = await ctx.ui.invoke(device, 'chat_saved_latest');
  const kinds = saved.chat?.events.filter((e) => e.type === 'rewound' || e.type === 'switched_back').map((e) => e.type);
  ctx.checkEqual(kinds, ['rewound', 'switched_back'], 'the saved chat keeps the rewind and the switch as marker lines');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step(`rewound to before message 2, the fork answered ${JSON.stringify(rewound.agent.concat('APPLE'))}, then switched back to the original session`);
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

const REACH_PICKER = '[data-cv-chat-reach-picker]';

function reachChips(device) {
  return device.page.evaluate((chat) => [...document.querySelectorAll(`${chat} [data-cv-chat-controls] [data-cv-chat-reach-chip]`)].map((c) => c.textContent.trim()), CHAT);
}

/**
 * Two vaults open, a Claude chat limited to one: the message box names that vault, a call naming it asks
 * in the chat naming only it, and a call naming the other vault is refused without a question, with
 * the reason as its result. Widening the reach from its pill shows "All open vaults".
 */
async function vaultReach(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['vault-reach'] });
  const device = await ctx.launchDevice('ch13', { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  const dir = path.dirname(vaultAt(ctx, 'ch13'));
  await ctx.flows.createVault(device, path.join(dir, 'Work.conduit'), PASSWORD);
  await ctx.ui.invoke(device, 'vault_create', { filePath: path.join(dir, 'Clinic.conduit'), masterPassword: PASSWORD });
  const open = await ctx.ui.invoke(device, 'open_vaults_list');
  ctx.checkEqual(open.vaults.length, 2, 'two vaults are open');
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitForText(device, 'Chat with Claude');

  ctx.checkEqual(await reachChips(device), ['All open vaults'], 'a new chat reaches all open vaults');
  await ctx.ui.clickSelector(device, `${CHAT} [data-cv-chat-controls] button[data-cv-chat-reach]`);
  ctx.check((await ctx.ui.bodyText(device)).includes('Includes vaults you open later'), 'New chat says all open vaults includes vaults opened later');
  await setCheckbox(device, 'All open vaults', false, { scope: REACH_PICKER });
  await setCheckbox(device, 'Clinic', false, { scope: REACH_PICKER });
  ctx.checkEqual(await reachChips(device), ['Work'], 'the message box names the one vault the chat can reach');
  await device.page.keyboard.press('Escape');
  await ctx.ui.waitFor(async () => !(await device.page.evaluate((css) => !!document.querySelector(css), REACH_PICKER)), { label: 'the reach list closing' });
  await selectChatMode(device, 'ask');
  await ctx.shot(device, 'chat-reach-new-chat');

  const card = await sendAndWaitForQuestion(ctx, device, 'List the entries in Work.');
  ctx.check(/Vault\s+Work/.test(card.text) && !card.text.includes('Clinic'), `the question names only the vault in reach: ${JSON.stringify(card.text)}`);
  ctx.checkEqual(await reachChips(device), ['Work'], 'once the chat started, the message box names the one vault it can reach');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  await waitForReply(ctx, device, 1);

  await ctx.ui.typeInto(device, MESSAGE_BOX, 'List the entries in Clinic.');
  await ctx.ui.clickSelector(device, SEND);
  await waitForReply(ctx, device, 2);
  const outputs = await toolOutputs(device);
  ctx.check(outputs[1]?.includes('This chat cannot reach the vault "Clinic".'), `the call naming the other vault was refused with the reason: ${JSON.stringify(outputs[1])}`);
  ctx.checkEqual(await pendingQuestions(device), [], 'nothing was asked about the other vault');
  const answers = standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
  ctx.checkEqual(answers, ['allow', 'deny'], 'Claude got Once for its own vault and a refusal for the other');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  await ctx.shot(device, 'chat-reach-refused');

  await ctx.ui.clickSelector(device, `${CHAT} [data-cv-chat-controls] button[data-cv-chat-reach]`);
  await setCheckbox(device, 'All open vaults', true, { scope: REACH_PICKER });
  await ctx.ui.waitFor(async () => JSON.stringify(await reachChips(device)) === JSON.stringify(['All open vaults']), { label: 'the message box showing all open vaults' });
  await device.page.keyboard.press('Escape');
  await ctx.ui.waitFor(async () => !(await device.page.evaluate((css) => !!document.querySelector(css), REACH_PICKER)), { label: 'the reach list closing' });
  await ctx.shot(device, 'chat-reach-widened');
  ctx.step(`a chat limited to Work was asked about Work and refused Clinic: ${JSON.stringify(outputs[1]?.slice(0, 80))}`);
}

/**
 * Rewind in a Codex chat, on the same screens as a Claude chat: the next message runs on a fork of the
 * Codex thread made at the turn before the message, the original keeps every turn, and switching back
 * resumes the original thread as it was.
 */
async function codexRewindBranch(ctx) {
  const standIns = ctx.providerStandIns({ codex: ['resume-part1', 'fork-rewind', 'resume-part2'], codexUserMcpServers: ['conduit'] });
  const device = await openChatTab(ctx, 'ch12', standIns);
  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Codex');
  await sendInChat(ctx, device, 'SAY first answer', 1);
  await sendInChat(ctx, device, 'SAY second answer', 2);

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="Message actions"]`, { index: 1 });
  await ctx.ui.clickText(device, 'Rewind to here', { exact: true, selector: '[role=menu] [role=menuitem]' });
  await ctx.ui.waitFor(async () => (await textOf(device, DIALOG))?.includes('kept as a hidden part'), { label: 'the rewind confirm step' });
  const confirm = await textOf(device, DIALOG);
  ctx.check(confirm.includes('Rewind to before this message?') && confirm.includes('SAY second answer'), `the confirm step names the message: ${JSON.stringify(confirm)}`);
  await ctx.shot(device, 'codex-rewind-confirm');
  await ctx.ui.clickText(device, 'Rewind', { exact: true, selector: `${DIALOG} button` });

  await ctx.ui.waitFor(async () => (await textOf(device, MARKER('rewound'))) !== null, { label: 'the marker of the hidden part' });
  ctx.checkEqual(await boxText(device), 'SAY second answer', 'your old text is back in the box');
  ctx.checkEqual((await chatState(device)).agent, ['first answer'], 'the chat went back to before the message');
  await ctx.ui.typeInto(device, MESSAGE_BOX, '');
  await sendInChat(ctx, device, 'SAY answer on the rewound branch', 2);
  ctx.checkEqual((await chatState(device)).agent, ['first answer', 'answer on the rewound branch'], 'the next reply came on the fork');
  await ctx.shot(device, 'codex-rewind-forked');

  await ctx.ui.clickText(device, 'Show hidden part', { exact: true, selector: `${MARKER('rewound')} button` });
  await ctx.ui.clickText(device, 'Switch back to this version', { exact: true, selector: `${MARKER('rewound')} button` });
  await ctx.ui.waitFor(async () => (await textOf(device, MARKER('switched_back'))) !== null, { label: 'switched back' });
  ctx.checkEqual((await chatState(device)).user, ['SAY first answer', 'SAY second answer'], 'switching back shows the hidden version again');
  await sendInChat(ctx, device, 'SAY third answer after resume', 3);
  ctx.checkEqual((await chatState(device)).agent.at(-1), 'third answer after resume', 'the reply after switching back came on the original thread');
  await ctx.shot(device, 'codex-rewind-switched-back');

  const log = standIns.codex.state().log;
  const [fork] = log.filter((e) => e.method === 'thread/fork');
  const [resume] = log.filter((e) => e.method === 'thread/resume');
  ctx.check(fork?.params.lastTurnId !== undefined && fork.params.approvalsReviewer === 'user' && fork.params.sandbox === 'read-only', 'the rewind forked the thread with Conduit\'s settings sent again');
  ctx.checkEqual(resume?.params.threadId, fork?.params.threadId, 'switching back resumed the original thread, not a fork');
  const saved = await ctx.ui.invoke(device, 'chat_saved_latest');
  const kinds = saved.chat?.events.filter((e) => ['rewound', 'switched_back', 'conversation'].includes(e.type)).map((e) => e.type);
  ctx.checkEqual(kinds, ['conversation', 'rewound', 'conversation', 'switched_back'], 'the saved chat names each thread after its marker');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected');
  ctx.step('a Codex chat rewound onto a fork of its thread, then switched back to the original thread');
}

const PAUSED = `${CHAT} [data-cv-chat-paused]`;

/**
 * Conduit quits while a Claude chat waits on a question. After the restart the chat is paused: the list
 * puts it in Working now as Paused, the chat says what closed and that the question will be asked
 * again, and no Claude process starts. Continue starts one on the saved session and asks the question
 * again in the chat; on Once the agent is told, calls the tool again under a new id, and the call runs
 * with no second question.
 */
async function restartShowsPaused(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
  const device = await openChatTab(ctx, 'ch14', standIns);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  const first = await sendAndWaitForQuestion(ctx, device, ECHO);
  ctx.check(first.text.includes('survives?'), `the question waits in the chat: ${JSON.stringify(first.text)}`);
  const [{ chatId }] = (await ctx.ui.invoke(device, 'chat_list')).chats;
  ctx.checkEqual(await toolStatuses(device), ['asking'], "the call's row is open into its question while it waits in the live reply");

  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  const listed = (await ctx.ui.invoke(restarted, 'chat_list')).chats.find((c) => c.chatId === chatId);
  ctx.checkEqual({ live: listed?.live, paused: listed?.paused }, { live: false, paused: true }, 'after the restart the chat is listed as paused, not running');
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch14'), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  const banner = await ctx.ui.waitFor(() => textOf(restarted, PAUSED), { label: 'the paused chat in the Chat tab' });
  for (const line of ['Paused because Conduit closed', 'One approval was waiting:', 'It will be asked again.', 'Nothing restarts by itself.']) {
    ctx.check(banner.includes(line), `the paused chat says "${line}": ${JSON.stringify(banner)}`);
  }
  ctx.checkEqual((await chatState(restarted)).status, 'paused', 'the chat header says Paused');
  ctx.checkEqual(await toolStatuses(restarted), ['cut_off'], 'the call cut off by the restart no longer spins');
  ctx.check((await ctx.ui.bodyText(restarted)).includes('Did not finish'), 'the cut-off call says Did not finish');
  const row = (await chatList(restarted)).flatMap((g) => g.rows.map((r) => ({ ...r, group: g.group }))).find((r) => r.id === chatId);
  ctx.checkEqual({ group: row?.group, activity: row?.activity }, { group: 'working', activity: 'paused' }, 'the list shows it in Working now as Paused');
  ctx.checkEqual(await questionCard(restarted), null, 'no question is asked before Continue');
  const launches = () => standIns.claude.state().log.filter((l) => l.kind === 'launch');
  ctx.checkEqual(launches().length, 1, 'no Claude process started after the restart: nothing carries on by itself');
  await ctx.shot(restarted, 'chat-paused-after-restart');

  await ctx.ui.clickText(restarted, 'Continue', { exact: true, selector: `${PAUSED} button` });
  const again = await ctx.ui.waitFor(() => questionCard(restarted), { label: 'the question asked again' });
  ctx.check(again.text.includes('survives?'), `Continue asks the waiting question again in the chat: ${JSON.stringify(again.text)}`);
  // Conduit asks this question itself, so it can show before the new process has logged its start.
  await ctx.ui.waitFor(() => launches().length > 1, { label: 'the Claude process Continue starts' });
  ctx.checkEqual(launches().length, 2, 'Continue started one Claude process');
  ctx.checkEqual(await textOf(restarted, PAUSED), null, 'the chat is no longer paused');
  await ctx.shot(restarted, 'chat-paused-asked-again');
  await ctx.ui.clickText(restarted, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  await ctx.ui.waitFor(async () => (await toolOutputs(restarted)).includes('echo: survives?') && (await chatState(restarted))?.status === 'ready', { label: 'the call run after Continue' });
  const after = await chatState(restarted);
  ctx.checkEqual(await toolStatuses(restarted), ['cut_off', 'done'], 'the old call stays cut off; the call asked again ran');
  ctx.checkEqual(after.user, [ECHO, 'Continue'], 'the chat shows Continue as the message that carried on');
  ctx.check((await ctx.ui.bodyText(restarted)).includes('Conduit told the agent it restarted'), 'the Continue message says Conduit told the agent it restarted');
  await ctx.shot(restarted, 'chat-paused-continued');

  const answers = standIns.claude.state().log.filter((l) => l.kind === 'canUseTool').map((l) => l.behavior);
  ctx.checkEqual(answers, [null, 'allow'], 'the call the agent made again ran on the answer given, asked once');
  const saved = await ctx.ui.invoke(restarted, 'chat_saved_latest');
  const answered = saved.chat?.events.filter((e) => e.type === 'question_answered').map((e) => e.choice);
  ctx.checkEqual(answered, ['once', 'once'], 'the saved chat holds the answer under the old call and the call made again');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('a chat Conduit closed under came back paused, asked its question again on Continue and ran the call once');
}

const WORK_LOCK = `[data-cv-vault-section][data-cv-vault-name="Work"] [data-cv-vault-lock]`;
const UNLOCK_PASSWORD = 'input[placeholder="Enter master password"]';
const UNLOCK_SUBMIT = '[data-dialog-content] form button[type=submit]';

/** The Chat tab of a new device with the vaults Work and Clinic open, its new chat limited to Work and asking about every call. */
async function chatOnWork(ctx, name, standIns) {
  const dir = path.dirname(vaultAt(ctx, name));
  const device = await ctx.launchDevice(name, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, path.join(dir, 'Work.conduit'), PASSWORD);
  await ctx.ui.invoke(device, 'vault_create', { filePath: path.join(dir, 'Clinic.conduit'), masterPassword: PASSWORD });
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await ctx.ui.clickSelector(device, `${CHAT} [data-cv-chat-controls] button[data-cv-chat-reach]`);
  await setCheckbox(device, 'All open vaults', false, { scope: REACH_PICKER });
  await setCheckbox(device, 'Clinic', false, { scope: REACH_PICKER });
  await device.page.keyboard.press('Escape');
  await ctx.ui.waitFor(async () => !(await device.page.evaluate((css) => !!document.querySelector(css), REACH_PICKER)), { label: 'the reach list closing' });
  await selectChatMode(device, 'ask');
  return device;
}

/** Locks Work past the warning; resolves with what the chat paused by it says. */
async function lockWork(ctx, device) {
  await ctx.ui.clickSelector(device, WORK_LOCK);
  await ctx.ui.waitFor(() => textOf(device, '[data-cv-lock-warning]'), { label: 'the warning before Work locks' });
  await ctx.ui.clickText(device, 'Lock and pause 1 chat', { exact: true, selector: `${DIALOG} button` });
  return ctx.ui.waitFor(async () => {
    const text = await textOf(device, PAUSED);
    return text?.includes('Paused because Work is locked') ? text : null;
  }, { label: 'the chat paused because Work is locked' });
}

/** Unlocks Work from the paused chat; resolves with what the chat says then. */
async function unlockWork(ctx, device) {
  await ctx.ui.clickText(device, 'Unlock Work', { exact: true, selector: `${PAUSED} button` });
  await ctx.ui.waitForText(device, 'Unlock vault');
  await ctx.ui.typeInto(device, UNLOCK_PASSWORD, PASSWORD);
  await ctx.ui.clickSelector(device, UNLOCK_SUBMIT);
  await ctx.ui.waitFor(async () => (await ctx.ui.invoke(device, 'open_vaults_list')).vaults.some((v) => v.displayName === 'Work'), { label: 'Work open again' });
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  return ctx.ui.waitFor(async () => {
    const text = await textOf(device, PAUSED);
    return text?.includes('Work is open again.') ? text : null;
  }, { label: 'the paused chat seeing Work open again' });
}

/**
 * Two vaults open, a Claude chat limited to Work waits on a question about Work. Locking Work from the
 * Vaults panel warns first and names the chat; Cancel keeps it open. Going ahead pauses the chat: the
 * question goes, the chat says Work is locked and offers Unlock, the list shows it Paused, and its
 * Claude process stops. Unlocking Work from the chat offers Continue, which tells the agent the vault
 * was locked and is open again; the agent calls again, is asked, and the call runs.
 */
async function lockVaultInUse(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
  const device = await chatOnWork(ctx, 'ch15', standIns);

  const first = await sendAndWaitForQuestion(ctx, device, ECHO);
  ctx.check(/Vault\s+Work/.test(first.text), `the question names Work: ${JSON.stringify(first.text)}`);
  const [{ chatId }] = (await ctx.ui.invoke(device, 'chat_list')).chats;
  const launches = () => standIns.claude.state().log.filter((l) => l.kind === 'launch');

  await ctx.ui.clickSelector(device, WORK_LOCK);
  const warning = await ctx.ui.waitFor(() => textOf(device, '[data-cv-lock-warning]'), { label: 'the warning before locking Work' });
  ctx.check(warning.includes('1 chat is using this vault right now.') && namedLines(warning, titleOf(ECHO)) === 1, `the warning names the chat: ${JSON.stringify(warning)}`);
  await ctx.shot(device, 'lock-vault-warning');
  await ctx.ui.clickText(device, 'Cancel', { exact: true, selector: `${DIALOG} button` });
  const stillOpen = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults.map((v) => v.displayName);
  ctx.checkEqual(stillOpen.sort(), ['Clinic', 'Work'], 'Cancel left Work open');
  ctx.check((await questionCard(device)) !== null, 'Cancel left the question waiting');

  const banner = await lockWork(ctx, device);
  ctx.check(banner.includes('Unlock Work to carry on.'), `the paused chat says how to carry on: ${JSON.stringify(banner)}`);
  ctx.checkEqual((await ctx.ui.invoke(device, 'open_vaults_list')).vaults.map((v) => v.displayName), ['Clinic'], 'Work locked; Clinic stays open');
  ctx.checkEqual(await questionCard(device), null, 'the question about Work was taken down');
  ctx.checkEqual(await pendingQuestions(device), [], 'nothing waits in the approval queue');
  ctx.checkEqual((await chatState(device)).status, 'paused', 'the chat header says Paused');
  ctx.check(!(await chatState(device)).notes.some((n) => n.startsWith('Work was locked, so this chat paused')), 'the paused banner says where it paused, so the transcript holds no second note');
  await ctx.ui.waitFor(async () => (await ctx.ui.invoke(device, 'chat_list')).chats.find((c) => c.chatId === chatId)?.paused === true, { label: 'the chat listed as paused' });
  const row = await ctx.ui.waitFor(async () => {
    const found = (await chatList(device)).flatMap((g) => g.rows.map((r) => ({ ...r, group: g.group }))).find((r) => r.id === chatId);
    return found?.activity === 'paused' ? found : null;
  }, { label: 'the chat list showing the chat Paused' });
  ctx.checkEqual(row.group, 'working', 'the list shows it in Working now as Paused');
  ctx.checkEqual(standIns.claude.state().log.filter((l) => l.kind === 'hostQuits').length, 1, 'the chat\'s Claude process stopped with the pause');
  await ctx.shot(device, 'chat-paused-vault-locked');

  const reopened = await unlockWork(ctx, device);
  ctx.check(reopened.includes('Paused because Work was locked'), `the banner says Work was locked: ${JSON.stringify(reopened)}`);
  ctx.checkEqual(launches().length, 1, 'nothing carried on by itself after the unlock');
  await ctx.shot(device, 'chat-paused-vault-open-again');

  await ctx.ui.clickText(device, 'Continue', { exact: true, selector: `${PAUSED} button` });
  const again = await ctx.ui.waitFor(() => questionCard(device), { label: 'the agent asking again after Continue' });
  ctx.check(again.text.includes('survives?'), `the agent called again and was asked: ${JSON.stringify(again.text)}`);
  ctx.checkEqual(launches().length, 2, 'Continue started one Claude process');
  ctx.check((await ctx.ui.bodyText(device)).includes('Conduit told the agent the vault was locked'), 'the Continue message says Conduit told the agent');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  await ctx.ui.waitFor(async () => (await toolOutputs(device)).includes('echo: survives?') && (await chatState(device))?.status === 'ready', { label: 'the call run after Continue' });
  await ctx.shot(device, 'chat-continued-after-unlock');

  const saved = await ctx.ui.invoke(device, 'chat_saved_latest');
  const told = saved.chat?.events.filter((e) => e.type === 'user_message').map((e) => e.text);
  ctx.checkEqual(told, [ECHO, 'Continue'], 'the saved chat shows Continue as the message that carried on');
  const kinds = saved.chat?.events.filter((e) => ['paused', 'question_taken_down'].includes(e.type)).map((e) => e.type);
  ctx.checkEqual(kinds, ['paused', 'question_taken_down'], 'the saved chat holds the pause and the question taken down');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('locking a vault a chat used warned, paused the chat and took its question down; unlocking and Continue carried it on');
}

/** A Claude Code that is installed but not signed in is found before the first message, not after it. */
async function claudeSignedOut(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['signed-out'], codex: ['account-read-chatgpt'] });
  const device = await openChatTab(ctx, 'ch50', standIns);
  await ctx.ui.waitForText(device, 'Claude Code is not signed in');
  const notice = await device.page.evaluate(() => document.querySelector('[data-cv-chat-provider-notice]')?.textContent ?? null);
  ctx.check(notice?.includes('claude auth login'), `the warning says how to sign in: ${notice}`);
  ctx.check(await device.page.evaluate(() => document.querySelector('[data-cv-chat-sign-in-terminal]') !== null), 'the warning offers a terminal to sign in');
  await ctx.ui.typeInto(device, '[data-cv-chat] textarea[aria-label="Message"]', 'Hello');
  ctx.check(await device.page.evaluate(() => document.querySelector('[data-cv-chat] button[aria-label="Send"]')?.disabled === true), 'Send is off before anything is sent');
  const spawns = (await ctx.providerSpawns(device)).map(startLine);
  ctx.check(spawns.includes('claude auth status --json'), `the app asked Claude how it is signed in: ${spawns.join(' | ')}`);
  ctx.check(!spawns.some((l) => l.includes('stream-json')), 'no chat process was started');
  await ctx.shot(device, 'claude-signed-out');
  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitFor(async () => device.page.evaluate(() => document.querySelector('[data-cv-chat-provider-notice]') === null), { label: 'the warning goes away for Codex, which is signed in' });
  ctx.check(!(await ctx.providerSpawns(device)).some((s) => s.program === 'codex' && s.args.includes('app-server')), 'picking Codex did not start it to read its sign-in');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected');
}

/** The menu item the user would click, driven in the main process; false when it is disabled. */
function clickMenuItem(ctx, device, menu, item) {
  return ctx.ui.mainEval(device, ({ Menu }, [menuLabel, itemLabel]) => {
    const found = Menu.getApplicationMenu()?.items.find((i) => i.label === menuLabel)?.submenu?.items.find((i) => i.label === itemLabel);
    if (!found) throw new Error(`${menuLabel} > ${itemLabel} is not in the menu`);
    if (!found.enabled) return false;
    found.click();
    return true;
  }, [menu, item], { label: `click ${menu} > ${item}` });
}

const menuItemEnabled = (ctx, device, menu, item) => ctx.ui.mainEval(device, ({ Menu }, [menuLabel, itemLabel]) => (
  Menu.getApplicationMenu()?.items.find((i) => i.label === menuLabel)?.submenu?.items.find((i) => i.label === itemLabel)?.enabled ?? null
), [menu, item], { label: `read ${menu} > ${item}` });

/**
 * Two vaults open, a Claude chat limited to Work waits on a question about Work. File > Lock all vaults
 * warns once, naming the chat; Cancel keeps both vaults open. Going ahead pauses the chat and locks both,
 * and the window stays in the app with both vaults listed as locked rows, not on the Vault Hub; the menu
 * item turns off with no vault open. Quit asks with the tray's words and, answered Cancel, keeps the app running.
 */
async function lockAllVaultsInUse(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['restart-mid-approval'] });
  const device = await chatOnWork(ctx, 'ch44', standIns);
  await sendAndWaitForQuestion(ctx, device, ECHO);

  ctx.checkEqual(await menuItemEnabled(ctx, device, 'File', 'Lock all vaults'), true, 'Lock all vaults is on while vaults are open');
  await clickMenuItem(ctx, device, 'File', 'Lock all vaults');
  const warning = await ctx.ui.waitFor(() => textOf(device, '[data-cv-lock-warning]'), { label: 'the warning before locking every vault' });
  ctx.check(warning.includes('1 chat is using your vaults right now.') && namedLines(warning, titleOf(ECHO)) === 1, `the warning names the chat once: ${JSON.stringify(warning)}`);
  await ctx.shot(device, 'lock-all-warning');
  await ctx.ui.clickText(device, 'Cancel', { exact: true, selector: `${DIALOG} button` });
  const stillOpen = (await ctx.ui.invoke(device, 'open_vaults_list')).vaults.map((v) => v.displayName);
  ctx.checkEqual(stillOpen.sort(), ['Clinic', 'Work'], 'Cancel left both vaults open');
  ctx.check((await questionCard(device)) !== null, 'Cancel left the question waiting');

  const quitAsked = await ctx.ui.mainEval(device, async ({ app, dialog }) => {
    const original = dialog.showMessageBox;
    const asked = [];
    dialog.showMessageBox = async (...args) => {
      asked.push(args.find((a) => a && typeof a === 'object' && 'detail' in a)?.detail ?? null);
      return { response: 1, checkboxChecked: false };
    };
    const event = { defaultPrevented: false, preventDefault() { this.defaultPrevented = true; } };
    try {
      app.emit('before-quit', event);
      await new Promise((resolve) => setTimeout(resolve, 300));
    } finally {
      dialog.showMessageBox = original;
    }
    return { held: event.defaultPrevented, asked };
  }, undefined, { label: 'ask to quit with a chat running' });
  ctx.check(quitAsked.held && quitAsked.asked.length === 1 && /^Stops 1 running chat/.test(quitAsked.asked[0] ?? ''), `Quit was held and asked with the tray's words: ${JSON.stringify(quitAsked)}`);
  ctx.checkEqual((await ctx.ui.invoke(device, 'open_vaults_list')).vaults.length, 2, 'answering Cancel left the app and both vaults as they were');

  await clickMenuItem(ctx, device, 'File', 'Lock all vaults');
  await ctx.ui.waitFor(() => textOf(device, '[data-cv-lock-warning]'), { label: 'the warning again' });
  await ctx.ui.clickText(device, 'Lock and pause 1 chat', { exact: true, selector: `${DIALOG} button` });
  await ctx.ui.waitFor(async () => (await ctx.ui.invoke(device, 'open_vaults_list')).vaults.length === 0, { label: 'both vaults locked' });
  const banner = await ctx.ui.waitFor(async () => {
    const text = await textOf(device, PAUSED);
    return text?.includes('Paused because') ? text : null;
  }, { label: 'the chat paused' });
  ctx.check(/Work/.test(banner) || /Clinic/.test(banner), `the paused chat says which vault locked: ${JSON.stringify(banner)}`);
  ctx.checkEqual(await questionCard(device), null, 'the question about Work was taken down');

  ctx.check(await device.page.evaluate(() => !!document.querySelector('[data-cv-app-shell]')), 'the window stayed in the app shell');
  const readRows = () => device.page.evaluate(() => [...document.querySelectorAll('[data-cv-vault-section]')].map((el) => [el.getAttribute('data-cv-vault-name'), el.getAttribute('data-cv-vault-state')]).filter(([name]) => name === 'Work' || name === 'Clinic').sort());
  const t0 = Date.now();
  let rows = await readRows();
  for (let i = 0; i < 20 && rows.length < 2; i += 1) {
    await new Promise((resolve) => setTimeout(resolve, 250));
    rows = await readRows();
  }
  ctx.step(`rows after ${Date.now() - t0} ms: ${JSON.stringify(rows)}; recent vaults: ${JSON.stringify((await ctx.ui.invoke(device, 'settings_get')).recent_vaults)}`);
  ctx.checkEqual(rows, [['Clinic', 'locked'], ['Work', 'locked']], 'the Vaults pane lists both vaults as locked rows');
  await ctx.ui.waitFor(async () => (await menuItemEnabled(ctx, device, 'File', 'Lock all vaults')) === false, { label: 'Lock all vaults turning off with no vault open' });
  ctx.checkEqual(await menuItemEnabled(ctx, device, 'File', 'New entry'), false, 'New entry is off with no unlocked vault');
  await ctx.shot(device, 'lock-all-locked-rows');
  ctx.step('Lock all vaults warned once naming the chat, paused it, and left the window in the app with locked rows; Quit asked first');
}

const PENDING = [];

export default {
  id: 'chats',
  title: 'Native Claude and Codex chats on the provider stand-ins',
  scenarios: [
    {
      id: 'provider-check-on-stand-ins',
      title: 'Settings, Chats and agents shows each provider\'s program, version and sign-in method, and every program start reaches a stand-in',
      needsBackend: false,
      run: onProviderStandIns(providerCheckOnStandIns),
    },
    {
      id: 'claude-signed-out',
      title: 'A Claude Code that is not signed in is named in the empty chat before anything is sent, with Send off and a terminal to sign in; Codex, which is signed in, shows no warning',
      needsBackend: false,
      run: onProviderStandIns(claudeSignedOut),
    },
    {
      id: 'send-and-reply',
      title: 'A sent message gets a streamed reply in the chat, the first tab in the middle pane after Home',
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
      id: 'tool-call-asks',
      title: "A Claude chat's tool call asks the user in the chat, and the answer is applied",
      needsBackend: false,
      run: onProviderStandIns(toolCallAsks),
    },
    {
      id: 'model-per-chat',
      title: 'The model button of a new chat lists both providers; a Claude chat changes model mid-chat; a Codex model starts a linked new chat on it that carries a summary; the Codex chat changes model mid-chat',
      needsBackend: false,
      run: onProviderStandIns(modelPerChat),
    },
    {
      id: 'effort-per-chat',
      title: 'A chat picks its effort before the first message and changes it between replies, for Claude and Codex, and a saved chat shows its last effort',
      needsBackend: false,
      run: onProviderStandIns(effortPerChat),
    },
    {
      id: 'new-chat-defaults',
      title: 'The model and effort set under Settings, Chats and agents, New chats survive a restart and a new chat starts Claude Code on them',
      needsBackend: false,
      run: onProviderStandIns(newChatDefaults),
    },
    {
      id: 'saved-across-restart',
      title: 'Send, quit and reopen: the chat is there, saved encrypted and read with no password',
      needsBackend: false,
      run: onProviderStandIns(savedAcrossRestart),
    },
    {
      id: 'codex-saved-across-restart',
      title: 'A Codex chat survives quit and reopen, and Continue carries it on on the same conversation',
      needsBackend: false,
      run: onProviderStandIns(codexSavedAcrossRestart),
    },
    {
      id: 'two-chats-at-once',
      title: 'Two chats at once: one keeps running while the other is open, switching keeps both, and the list pins and finds them',
      needsBackend: false,
      run: onProviderStandIns(twoChatsAtOnce),
    },
    {
      id: 'rewind-branch',
      title: 'Rewind on an own message goes back, returns the old text to the box and keeps the rewound part behind a marker',
      needsBackend: false,
      run: onProviderStandIns(rewindBranch),
    },
    {
      id: 'screenshots-in-settings',
      title: 'Settings, Chats and agents says Conduit keeps its copy of screenshots encrypted for 30 days and Claude Code and Codex keep their own, and offers "Delete screenshots now"',
      needsBackend: false,
      run: onProviderStandIns(screenshotsInSettings),
    },
    {
      id: 'vault-reach',
      title: 'A chat limited to one of two open vaults is asked about that vault only and refused the other; its header chips show and change its reach',
      needsBackend: false,
      run: onProviderStandIns(vaultReach),
    },
    {
      id: 'codex-rewind-branch',
      title: 'Rewind in a Codex chat forks its thread at the turn before the message, and switching back resumes the original thread',
      needsBackend: false,
      run: onProviderStandIns(codexRewindBranch),
    },
    {
      id: 'refuses-device-without-stand-ins',
      title: 'A chat scenario cannot start a device without the provider stand-ins',
      needsBackend: false,
      run: onProviderStandIns(refusesDeviceWithoutStandIns),
    },
    {
      id: 'restart-shows-paused',
      title: 'After a restart a chat that was running shows as paused with a note, and nothing resumes until Continue',
      needsBackend: false,
      run: onProviderStandIns(restartShowsPaused),
    },
    {
      id: 'lock-all-vaults-in-use',
      title: 'File > Lock all vaults warns once naming the chats it pauses, then locks every vault and stays in the app with locked rows; Quit asks with the tray words',
      needsBackend: false,
      run: onProviderStandIns(lockAllVaultsInUse),
    },
    {
      id: 'lock-vault-in-use',
      title: 'Locking a vault a chat uses warns, closes its sessions and pauses the chat; reopening it lets the chat carry on',
      needsBackend: false,
      run: onProviderStandIns(lockVaultInUse),
    },
    {
      id: 'header-fits-narrow-pane',
      title: 'The chat header and the message box keep every control inside the pane at any width, the box wrapping its controls when it is narrow',
      needsBackend: false,
      run: onProviderStandIns(headerFitsNarrowPane),
    },
    {
      id: 'reply-wraps-in-pane',
      title: 'A reply with a wide table, long inline code, a long link and a long command wraps inside the chat at any pane width; only the table and the code block scroll, each in its own box',
      needsBackend: false,
      run: onProviderStandIns(replyWrapsInPane),
    },
    {
      id: 'list-dialog-survives-resize',
      title: 'A dialog opened from the chat list and its typed text survive the window crossing the width where the side panes fold into one rail',
      needsBackend: false,
      run: onProviderStandIns(dialogSurvivesResize),
    },
    {
      id: 'window-never-slides',
      title: 'With a chat open beside a live session, a box that outgrows the shell does not make the window scroll by wheel, script or focus',
      needsBackend: false,
      run: onProviderStandIns(windowNeverSlides),
    },
    {
      id: 'agent-session-stays-in-chat',
      title: 'A session an outside agent opens gets a tab and a place in the Outside agents group of the Chats list, and the open tab stays the chat, or the session the user is in',
      needsBackend: false,
      run: onProviderStandIns(agentOpenedSessionStaysInChat),
    },
    {
      id: 'chat-sessions-in-chat-tab',
      title: 'A session a chat\'s own agent opens is a sub-tab of the Chat tab with a row under its chat, shown beside the chat or one at a time when narrow, Pop out makes it a pane tab and Back to chat puts it back',
      needsBackend: false,
      run: onProviderStandIns(chatOpenedSessionsStayInChat),
    },
    {
      id: 'thinking-inline',
      title: 'Claude and Codex replies show their thinking inline: a folded Thinking row ahead of the reply that opens to the thinking text, live and after a restart',
      needsBackend: false,
      run: onProviderStandIns(thinkingInline),
    },
    {
      id: 'chats-named-after-first-message',
      title: 'A new Claude or Codex chat is named after its first message in the background: the reply does not wait, the row and header reveal the name once, a rename made meanwhile wins, and the names stay after a restart',
      needsBackend: false,
      run: onProviderStandIns((ctx) => chatsNamedAfterFirstMessage(ctx, PASSWORD)),
    },
    {
      id: 'stays-fast-and-in-place',
      title: 'While the chat\'s agent prints 400 lines into a shell out of sight the window answers within 100 ms, a long chat stays where the user left it as words arrive, and an opened tool row stays open when the reply ends',
      needsBackend: false,
      run: onProviderStandIns((ctx) => chatStaysFast(ctx, PASSWORD)),
    },
    {
      id: 'waiting-read-mid-reply',
      title: 'Two messages sent while Claude works wait over the message box and are read together after its step, in the same reply',
      needsBackend: false,
      run: onProviderStandIns((ctx) => waitingReadMidReply(ctx, { device: 'ch71', provider: 'Claude', password: PASSWORD })),
    },
    {
      id: 'codex-waiting-read-mid-reply',
      title: 'The same in a Codex chat',
      needsBackend: false,
      run: onProviderStandIns((ctx) => waitingReadMidReply(ctx, { device: 'ch61', provider: 'Codex', password: PASSWORD })),
    },
    {
      id: 'stop-holds-waiting',
      title: 'Stop in a Claude chat, with a message on its way to the agent, holds what waits and starts nothing; the next message takes the held ones along',
      needsBackend: false,
      run: onProviderStandIns((ctx) => stopHoldsWaiting(ctx, { device: 'ch62', provider: 'Claude', password: PASSWORD })),
    },
    {
      id: 'codex-stop-holds-waiting',
      title: 'The same in a Codex chat',
      needsBackend: false,
      run: onProviderStandIns((ctx) => stopHoldsWaiting(ctx, { device: 'ch63', provider: 'Codex', password: PASSWORD })),
    },
    {
      id: 'send-now',
      title: 'Send now on one waiting message stops Claude\'s reply and sends that one alone; the others stay and follow',
      needsBackend: false,
      run: onProviderStandIns((ctx) => sendNowOne(ctx, { device: 'ch64', provider: 'Claude', password: PASSWORD })),
    },
    {
      id: 'codex-send-now',
      title: 'The same in a Codex chat',
      needsBackend: false,
      run: onProviderStandIns((ctx) => sendNowOne(ctx, { device: 'ch65', provider: 'Codex', password: PASSWORD })),
    },
    {
      id: 'change-waiting',
      title: 'Edit, Up and Remove take a message off the list, the 21st is refused with its text kept, and Cmd or Ctrl+Enter sends what was typed now',
      needsBackend: false,
      run: onProviderStandIns((ctx) => changeWaiting(ctx, { device: 'ch66', password: PASSWORD })),
    },
    {
      id: 'waiting-kept-after-quit',
      title: 'Waiting messages come back held after a quit, Continue leaves them held, and deleting the chat deletes their file',
      needsBackend: false,
      run: onProviderStandIns((ctx) => waitingKeptAfterQuit(ctx, { device: 'ch67', password: PASSWORD })),
    },
    {
      id: 'waiting-kept-after-kill',
      title: 'A message handed over as Conduit is killed comes back held and marked as maybe read, and only its own Send now sends it',
      needsBackend: false,
      run: onProviderStandIns((ctx) => waitingKeptAfterKill(ctx, { device: 'ch68', password: PASSWORD })),
    },
    {
      id: 'maybe-read-stays-behind',
      title: 'After a kill a new message takes the held messages along, but leaves the one the agent may already have read on the list',
      needsBackend: false,
      run: onProviderStandIns((ctx) => maybeReadStaysBehind(ctx, { device: 'ch72', password: PASSWORD })),
    },
    {
      id: 'lock-holds-waiting',
      title: 'Locking a vault the chat uses holds its waiting messages; unlocking and Continue send none of them',
      needsBackend: false,
      run: onProviderStandIns((ctx) => lockHoldsWaiting(ctx, { device: 'ch69', chatOnWork, lockWork, unlockWork })),
    },
    ...PENDING.map(([id, title, pending]) => ({ id, title, pending })),
  ],
};
