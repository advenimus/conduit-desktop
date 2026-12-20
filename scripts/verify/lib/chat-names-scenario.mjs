// A new chat is named after its first message by the provider stand-in, in the background: the reply
// does not wait for the name, the list row and the header show the first message until the name comes,
// then reveal it once (paused at set points for photos), and the name stays after a restart. A name the
// user gives while the name is being made wins, and the made one is dropped. A Codex chat is named on
// Codex's small model. Every naming run went to a stand-in with no tool, MCP server or saved session.

import fs from 'node:fs';
import { vaultAt } from './scenario-helpers.mjs';
import { restartDevice } from './trust-flows.mjs';
import { standInTitle } from '../../provider-stand-ins/stand-in.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const HEADER_TITLE = `${CHAT} [data-cv-chat-header] [data-cv-chat-title]`;
const LIST = '[data-cv-chat-list]';
// Long enough that its title is cut short in the list row, as most first messages are.
const APPLE = 'Remember the word APPLE for the rest of this chat, then reply ok.';
const BANANA = 'Remember the word BANANA. Reply ok.';
const CODEX_PROMPT = 'SAY slow150 Hello from the stand-in model, streamed in parts.';
const OWN_NAME = 'My fruit chat';
const NAMED = '[chats] named a chat after its first message';
const DROPPED = '[chats] the chat had a name of its own before the made one came; the made one is dropped';
/** Points in the reveal to photograph: the old title fading, then the new one coming in word by word. */
const FADE_FRAME_MS = 50;
const WORD_FRAMES_MS = [40, 110, 190];

const titleOf = (prompt) => prompt.replace(/[\s.,;:!?…]+$/, '') || prompt;

function shown(device) {
  return device.page.evaluate(({ header, list }) => ({
    header: document.querySelector(header)?.innerText.trim() ?? null,
    rows: [...document.querySelectorAll(`${list} [data-cv-chat-entry]`)].map((r) => r.querySelector('[data-cv-chat-title]')?.innerText.trim() ?? null),
    revealing: document.querySelectorAll('[data-cv-title-reveal]').length,
  }), { header: HEADER_TITLE, list: LIST });
}

function replies(device) {
  return device.page.evaluate((chat) => ({
    agent: [...document.querySelectorAll(`${chat} [data-cv-chat-agent]`)].map((el) => el.innerText.trim()),
    status: document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status') ?? null,
  }), CHAT);
}

async function send(ctx, device, text) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(async () => {
    const r = await replies(device);
    return r.agent.length === 1 && r.status === 'ready';
  }, { label: `the reply to "${text}"` });
}

/**
 * Notes each reveal step of every title, and while held pauses its animations as it starts, so a
 * frame can be set and photographed. Nothing about the reveal itself is changed.
 */
function watchReveals(device) {
  return device.page.evaluate(() => {
    globalThis.__cvReveals = [];
    globalThis.__cvHoldReveals = false;
    new MutationObserver((records) => {
      for (const { target } of records) {
        const phase = target.getAttribute('data-cv-title-reveal');
        if (!phase) continue;
        const where = target.closest('[data-cv-chat-header]') ? 'header' : target.closest('[data-cv-chat-entry]') ? 'row' : 'elsewhere';
        globalThis.__cvReveals.push({ where, phase });
        if (globalThis.__cvHoldReveals) for (const a of target.getAnimations({ subtree: true })) a.pause();
      }
    }).observe(document.body, { attributes: true, attributeFilter: ['data-cv-title-reveal'], subtree: true });
  });
}

const reveals = (device) => device.page.evaluate(() => globalThis.__cvReveals);
const holdReveals = (device, on) => device.page.evaluate((hold) => (globalThis.__cvHoldReveals = hold), on);

/** Sets every title animation under way to `ms` from its start (delays included), paused there. */
function seekReveals(device, ms) {
  return device.page.evaluate((t) => {
    for (const el of document.querySelectorAll('[data-cv-title-reveal]')) {
      for (const a of el.getAnimations({ subtree: true })) {
        a.pause();
        a.currentTime = t;
      }
    }
    return new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
  }, ms);
}

function playReveals(device) {
  return device.page.evaluate(() => {
    for (const el of document.querySelectorAll('[data-cv-title-reveal]')) for (const a of el.getAnimations({ subtree: true })) a.play();
  });
}

/**
 * What goes wrong in the layout while titles reveal: a box around a title that scrolls sideways (the list
 * showing a scrollbar), or a word that is not inline (the ellipsis then cuts after a whole word, not where
 * the settled title cuts).
 */
function revealLayout(device) {
  return device.page.evaluate(() => {
    const problems = [];
    for (const el of document.querySelectorAll('[data-cv-title-reveal]')) {
      const where = el.closest('[data-cv-chat-header]') ? 'header' : 'row';
      for (let a = el.parentElement; a; a = a.parentElement) {
        const { overflowX } = getComputedStyle(a);
        if ((overflowX === 'auto' || overflowX === 'scroll') && a.scrollWidth > a.clientWidth) problems.push(`${where}: a scroller ${a.scrollWidth - a.clientWidth}px too wide`);
      }
      for (const word of el.querySelectorAll('.animate-title-in')) {
        const { display } = getComputedStyle(word);
        if (display !== 'inline') problems.push(`${where}: a word is ${display}`);
      }
    }
    return problems;
  });
}

async function waitForPhase(ctx, device, phase, count) {
  await ctx.ui.waitFor(async () => (await reveals(device)).filter((r) => r.phase === phase).length >= count, { label: `${count} titles at the reveal's "${phase}" step` });
}

const logCount = (device, line) => fs.readFileSync(device.mainLog, 'utf8').split(line).length - 1;
const namingRuns = (standIn) => standIn.state().log.filter((e) => e.kind === 'name');

async function setTheme(ctx, device, theme) {
  await ctx.ui.dispatchDocumentEvent(device, 'conduit:theme-change', { theme });
  await ctx.ui.sleep(900);
}

async function renameInHeader(ctx, device, name) {
  await ctx.ui.clickSelector(device, HEADER_TITLE);
  await ctx.ui.typeInto(device, '[role="dialog"] input[aria-label="Chat name"]', name);
  await ctx.ui.clickText(device, 'Rename', { exact: true, selector: '[role="dialog"] button' });
}

/** A Claude chat is named after its first message, with the reveal photographed at four points. */
async function claudeChatNamed(ctx, device, standIns) {
  await send(ctx, device, APPLE);
  await ctx.ui.waitFor(() => namingRuns(standIns.claude).length === 1 && standIns.claude.state().log.some((e) => e.kind === 'name-held'), { label: 'the naming run waiting on the stand-in' });
  ctx.checkEqual((await replies(device)).agent.length, 1, 'the reply came while the name was still being made: naming never holds the chat up');
  await ctx.ui.waitFor(async () => (await shown(device)).rows.includes(titleOf(APPLE)), { label: 'the chat in the list' });
  ctx.checkEqual((await shown(device)).header, titleOf(APPLE), 'until the name comes, the header shows the first message');
  await ctx.shot(device, 'chat-title-before-dark');

  await holdReveals(device, true);
  standIns.claude.releaseName();
  await waitForPhase(ctx, device, 'out', 2);
  await seekReveals(device, FADE_FRAME_MS);
  ctx.checkEqual(await revealLayout(device), [], 'while the old title fades, nothing around the row or the header scrolls sideways');
  await ctx.shot(device, 'chat-title-reveal-1-fade');
  await playReveals(device);
  await waitForPhase(ctx, device, 'in', 2);
  for (const [i, ms] of WORD_FRAMES_MS.entries()) {
    await seekReveals(device, ms);
    ctx.checkEqual(await revealLayout(device), [], `${ms} ms into the words, nothing scrolls sideways and every word is inline`);
    await ctx.shot(device, `chat-title-reveal-${i + 2}-words`);
  }
  await holdReveals(device, false);
  await playReveals(device);
  await ctx.ui.waitFor(async () => (await shown(device)).revealing === 0, { label: 'the reveal ending' });

  const named = standInTitle(APPLE);
  const after = await shown(device);
  ctx.checkEqual({ header: after.header, row: after.rows.includes(named) }, { header: named, row: true }, 'the list row and the header show the made name');
  const steps = await reveals(device);
  ctx.checkEqual(['row', 'header'].map((w) => steps.filter((s) => s.where === w).map((s) => s.phase)), [['out', 'in'], ['out', 'in']], 'the row and the header each played the reveal once: fade, then the words');
  ctx.checkEqual(logCount(device, NAMED), 1, 'the main log says the chat was named');

  const [run] = namingRuns(standIns.claude);
  ctx.checkEqual(run.prompt, APPLE, 'the naming run got the first message exactly as the chat saved it');
  ctx.check(run.args[0] === '-p' && run.args.includes('--no-session-persistence') && run.args.includes('--strict-mcp-config'), `the naming run was one print-mode run with no MCP server and no saved session: ${run.args.join(' ')}`);
  ctx.checkEqual(run.args[run.args.indexOf('--model') + 1], 'haiku', 'Claude named the chat on the Haiku alias');
  ctx.checkEqual(standIns.claude.state().log.filter((e) => e.kind === 'launch').length, 1, 'naming used no recorded Claude process: the only launch is the chat');
  ctx.checkEqual(standIns.claude.state().position.segment, 1, 'the naming run left the next recording for the next chat');
}

/** The user renames a chat while its name is being made: the user's name stays and the made one is dropped. */
async function userRenameWins(ctx, device, standIns) {
  await ctx.ui.clickText(device, 'New chat', { exact: true, selector: `${LIST} button` });
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await send(ctx, device, BANANA);
  await ctx.ui.waitFor(() => namingRuns(standIns.claude).length === 2 && standIns.claude.state().log.filter((e) => e.kind === 'name-held').length === 2, { label: 'the second naming run waiting' });
  await ctx.ui.waitFor(async () => {
    const now = await shown(device);
    return now.header === titleOf(BANANA) && now.rows.includes(titleOf(BANANA));
  }, { label: 'the second chat titled by its first message, in the header and the list' });
  await ctx.shot(device, 'chat-title-before-light');
  const stepsBefore = (await reveals(device)).length;

  await renameInHeader(ctx, device, OWN_NAME);
  await ctx.ui.waitFor(async () => (await shown(device)).rows.includes(OWN_NAME), { label: "the user's name in the list" });
  standIns.claude.releaseName();
  await ctx.ui.waitFor(() => logCount(device, DROPPED) === 1, { label: 'the made name dropped' });
  ctx.checkEqual((await shown(device)).header, OWN_NAME, "the user's name stays after the made name came");
  ctx.checkEqual((await reveals(device)).length, stepsBefore, 'a rename swaps the title at once, with no reveal');

  await renameInHeader(ctx, device, '');
  await ctx.ui.waitFor(async () => (await shown(device)).header === titleOf(BANANA), { label: "the user's name cleared" });
  ctx.check(!(await shown(device)).rows.includes(standInTitle(BANANA)), 'with the user name cleared the chat goes back to its first message: the made name was never kept');
}

/** A Codex chat is named on Codex's small model, at low effort, by an ephemeral thread on a naming app-server. */
async function codexChatNamed(ctx, device, standIns) {
  await ctx.ui.clickText(device, 'New chat', { exact: true, selector: `${LIST} button` });
  await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, 'Chat with Codex');
  await send(ctx, device, CODEX_PROMPT);
  await ctx.ui.waitFor(() => namingRuns(standIns.codex).length === 1, { label: 'the Codex naming run' });
  standIns.codex.releaseName();
  await ctx.ui.waitFor(async () => (await shown(device)).header === standInTitle(CODEX_PROMPT), { label: 'the Codex chat named' });
  const [run] = namingRuns(standIns.codex);
  ctx.checkEqual(run.prompt, CODEX_PROMPT, 'the Codex naming run got the first message exactly');
  ctx.checkEqual(run.args, ['app-server', '-c', 'default_permissions="conduit_naming"', '-c', 'permissions.conduit_naming.filesystem={":root"="deny"}'], 'Codex named the chat on an app-server of its own whose permission profile denies every path');
  const thread = standIns.codex.state().log.find((e) => e.kind === 'name-thread')?.params;
  ctx.checkEqual(
    { model: thread?.model, effort: thread?.config?.model_reasoning_effort, ephemeral: thread?.ephemeral, raw: thread?.experimentalRawEvents, approvals: thread?.approvalPolicy },
    { model: 'gpt-6-luna', effort: 'low', ephemeral: true, raw: true, approvals: 'never' },
    'on one ephemeral thread on its small model at low effort, every model item told to the app, asking nothing',
  );
  ctx.checkEqual(standIns.codex.state().log.filter((e) => e.kind === 'launch').length, 1, 'naming used no recorded Codex process: the only app-server is the chat');
}

/** `vaultKey`: the master password of the device's vault. */
export async function chatsNamedAfterFirstMessage(ctx, vaultKey) {
  const standIns = ctx.providerStandIns({ claude: ['thinking-text', 'thinking-text'], codex: ['stream-reply'], holdName: true });
  const device = await ctx.launchDevice('ch80', { env: standIns.env, settings: { name_chats_automatically: true } });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ch80'), vaultKey);
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await watchReveals(device);

  await setTheme(ctx, device, 'dark');
  await claudeChatNamed(ctx, device, standIns);
  await ctx.shot(device, 'chat-title-after-dark');
  await setTheme(ctx, device, 'light');
  await ctx.shot(device, 'chat-title-after-light');
  await userRenameWins(ctx, device, standIns);
  await codexChatNamed(ctx, device, standIns);

  const runs = { claude: namingRuns(standIns.claude).length, codex: namingRuns(standIns.codex).length };
  const restarted = await restartDevice(ctx, device, { env: standIns.env });
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, 'ch80'), vaultKey, { expect: 'unlocked' });
  const { chats } = await ctx.ui.invoke(restarted, 'chat_list');
  const titles = chats.map((c) => [c.title, c.autoTitled]).sort();
  ctx.checkEqual(titles, [[standInTitle(APPLE), true], [standInTitle(CODEX_PROMPT), true], [titleOf(BANANA), false]].sort(), 'after a restart each chat keeps the name it had: the two made names, and the first message where the user cleared their own');
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await shown(restarted)).rows.length === 3, { label: 'the list after the restart' });
  ctx.checkEqual((await shown(restarted)).revealing, 0, 'the list loads with no reveal');
  ctx.checkEqual({ claude: namingRuns(standIns.claude).length, codex: namingRuns(standIns.codex).length }, runs, 'no chat was named again after the restart');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the Claude stand-in saw nothing unexpected, naming runs included');
  ctx.checkEqual(standIns.codex.state().diverged, null, 'the Codex stand-in saw nothing unexpected, naming runs included');
  ctx.step(`named "${standInTitle(APPLE)}" (Claude) and "${standInTitle(CODEX_PROMPT)}" (Codex); a rename during naming kept "${OWN_NAME}"`);
}
