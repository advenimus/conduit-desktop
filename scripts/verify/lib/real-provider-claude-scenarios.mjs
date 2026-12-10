// Claude-only scenarios of the opt-in real-providers suite: a crash with a question open, the version
// rule for a Claude Code older or newer than the tested one, and a Claude process stopped and resumed
// while a question waits. They use the owner's sign-in and a little of their plan, on Haiku where the
// chat can switch to it.

import { execFileSync } from 'node:child_process';
import { OLDEST_VERSIONS, TESTED_VERSIONS } from '../../../electron/services/ai/providers/provider-versions.ts';
import { CheckError } from './context.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { readDeviceSettings } from './settings-file.mjs';
import { selectOption } from './ui-forms.mjs';
import {
  CHAT, MODE, QUESTION_CARD, VERSION_NOTE,
  chatState, checkNoErrorNotes, launchOnReal, openRealChat, realEnv, realProgram, replyAnsweringOnce, send,
} from './real-provider-scenarios.mjs';

const PASSWORD = 'verify-real-providers-password-1';
const REPLY_MS = 180_000;
const MODEL = `${CHAT} select[aria-label="Model"]`;
const PAUSED = `${CHAT} [data-cv-chat-paused]`;
const ENTRY = (n) => `real-provider-check-${String(n).padStart(2, '0')}`;
const LIST_PROMPT = "Use Conduit's entry_list tool once to list the entries in my vault, then reply with only the name of the entry you found. Use no other tool.";
const SUSPENDED_MS = 20_000;
const ANSWERED_WHILE_STOPPED_MS = 10_000;
const GONE_MS = 15_000;

/** Every process under `pid`, from one `ps` read. */
function descendants(pid) {
  const rows = execFileSync('ps', ['-Ao', 'pid=,ppid=,stat=,command='], { encoding: 'utf8' })
    .split('\n')
    .map((line) => /^\s*(\d+)\s+(\d+)\s+(\S+)\s+(.*)$/.exec(line))
    .filter(Boolean)
    .map((m) => ({ pid: Number(m[1]), ppid: Number(m[2]), stat: m[3], command: m[4] }));
  const found = [];
  const queue = [pid];
  while (queue.length > 0) {
    const parent = queue.shift();
    for (const row of rows) {
      if (row.ppid === parent) {
        found.push(row);
        queue.push(row.pid);
      }
    }
  }
  return found;
}

/** The chat's Claude process (the program started with stream-json) and the processes it started. */
function claudeProcesses(device, file) {
  const all = descendants(device.pid);
  const claude = all.filter((p) => p.command.startsWith(file) && p.command.includes('stream-json'));
  if (claude.length !== 1) throw new CheckError(`Check failed: expected one Claude chat process under the app, found ${claude.length}`);
  return { claude: claude[0], children: descendants(claude[0].pid) };
}

function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch {
    return false;
  }
}

function stateOf(pid) {
  return execFileSync('ps', ['-o', 'stat=', '-p', String(pid)], { encoding: 'utf8' }).trim();
}

const pause = (ms) => new Promise((r) => setTimeout(r, ms));

/** A first short reply on Claude Code's default model, then the chat switched to Haiku for the rest. */
async function onHaiku(ctx, device) {
  await send(ctx, device, 'Reply with only: ok');
  await replyAnsweringOnce(ctx, device, 1);
  const haiku = await ctx.ui.waitFor(
    () => device.page.evaluate((sel) => [...(document.querySelector(sel)?.options ?? [])].find((o) => /haiku/i.test(`${o.value} ${o.text}`))?.value ?? null, MODEL),
    { label: 'Haiku in the model list' },
  );
  await selectOption(device, MODEL, haiku);
  ctx.step(`chat switched to ${haiku}`);
  return haiku;
}

/** Waits for the question card and returns its text, answering nothing. */
function waitForQuestion(ctx, device) {
  return ctx.ui.waitFor(async () => (await chatState(device))?.question ?? null, { label: 'the tool call asking in the chat', timeoutMs: REPLY_MS });
}

function chatStarts(starts, file) {
  return starts.filter((s) => s.program === 'claude' && s.command === file && s.args.includes('stream-json'));
}

const spawns = (ctx, device) => ctx.ui.mainEval(device, () => globalThis.__cvProviderSpawns ?? [], undefined, { label: 'read provider starts' });

/**
 * The app is killed while a real Claude chat waits on a question. The chat's Claude process and its
 * MCP server end with it; after a relaunch the chat is paused; Continue asks the question again from
 * Conduit's record; on Once the agent is told, calls the tool again, and the call runs with no second
 * question, on the model the chat was switched to.
 */
export async function realCrashThenContinue(ctx, name) {
  const { device, file, env } = await openRealChat(ctx, name, 'claude');
  await ctx.flows.addEntry(device, { name: ENTRY(7), entry_type: 'ssh', host: '192.0.2.10', port: 22 });
  await selectOption(device, MODE, 'ask');
  const haiku = await onHaiku(ctx, device);
  await send(ctx, device, LIST_PROMPT);
  const asked = await waitForQuestion(ctx, device);
  ctx.check(/entry_list|list/i.test(asked), `the entry_list call asks first: ${JSON.stringify(asked.slice(0, 160))}`);

  const { claude, children } = claudeProcesses(device, file);
  const provider = [claude, ...children];
  ctx.step(`killing the app with Claude ${claude.pid} and ${children.length} process(es) under it waiting`);
  await ctx.killDevice(device);
  const deadline = Date.now() + GONE_MS;
  while (Date.now() < deadline && provider.some((p) => alive(p.pid))) await pause(250);
  const left = provider.filter((p) => alive(p.pid));
  for (const p of left) ctx.onClose(`stop leftover ${p.pid}`, () => alive(p.pid) && process.kill(p.pid, 'SIGKILL'));
  ctx.checkEqual(left.map((p) => p.command.slice(0, 80)), [], 'the chat\'s Claude process and its MCP server ended with the app');

  const again = await launchOnReal(ctx, name, env);
  await ctx.flows.waitForScreen(again, 'hub');
  await ctx.flows.openVault(again, vaultAt(ctx, name), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(again, '[data-tabbar] [data-cv-tab="__chat__"]');
  const banner = await ctx.ui.waitFor(() => again.page.evaluate((sel) => document.querySelector(sel)?.innerText ?? null, PAUSED), { label: 'the paused chat' });
  ctx.check(banner.includes('One approval was waiting:') && banner.includes('It will be asked again.'), `the chat is paused with the question kept: ${JSON.stringify(banner)}`);
  ctx.checkEqual(chatStarts(await spawns(ctx, again), file).length, 0, 'no Claude process started after the relaunch before Continue');

  await ctx.ui.clickText(again, 'Continue', { exact: true, selector: `${PAUSED} button` });
  const askedAgain = await waitForQuestion(ctx, again);
  ctx.step(`asked again: ${JSON.stringify(askedAgain.slice(0, 160))}`);
  await ctx.ui.clickText(again, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });

  const later = [];
  await ctx.ui.waitFor(async () => {
    const s = await chatState(again);
    if (s?.question && !s.question.startsWith(askedAgain.slice(0, 40))) {
      later.push(s.question);
      if (later.length > 2) throw new CheckError('Check failed: the agent kept asking after Continue');
      await ctx.ui.clickText(again, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
      return false;
    }
    return s?.status === 'ready' && s.tools.some((t) => t.status === 'done' && /entry_list/.test(t.name));
  }, { label: 'the call made again and the reply', timeoutMs: REPLY_MS, intervalMs: 500 });
  const after = await chatState(again);
  const tools = after.tools.filter((t) => /entry_list/.test(t.name)).map((t) => t.status);
  ctx.checkEqual(tools, ['cut_off', 'done'], 'the call cut off by the crash stays cut off; the agent called again and it ran');
  ctx.checkEqual(later, [], 'the call made again ran on the answer given after Continue, with no second question');
  ctx.check((after.agent.at(-1) ?? '').includes(ENTRY(7)), `the reply used the tool's result: ${JSON.stringify(after.agent.at(-1))}`);
  checkNoErrorNotes(ctx, after);
  const resumed = chatStarts(await spawns(ctx, again), file);
  ctx.checkEqual(resumed.length, 1, 'Continue started one Claude process');
  const flags = resumed[0].args.join(' ');
  ctx.check(/--resume[= ]\S/.test(flags) && new RegExp(`--model[= ]${haiku}(\\s|$)`).test(flags), `it resumed the session on ${haiku}: ${JSON.stringify(resumed[0].args.filter((a) => !a.startsWith('{')))}`);
  await ctx.shot(again, 'claude-real-crash-continued');
  ctx.step(`after the crash the agent called entry_list again and it ran: ${JSON.stringify(after.agent.at(-1))}`);
}

function compareVersions(a, b) {
  const pa = a.split('.').map(Number);
  const pb = b.split('.').map(Number);
  for (let i = 0; i < 3; i++) if (pa[i] !== pb[i]) return pa[i] - pb[i];
  return 0;
}

/**
 * The version rule, for whichever Claude Code runs (CONDUIT_VERIFY_CLAUDE picks another copy): older
 * than the oldest supported version, no chat starts and the chat says the version needed and how to
 * update; newer than the tested one, the chat runs and says once that this version was not tested, and
 * a second chat does not; in between, both chats run with no note.
 */
export async function realVersionRule(ctx, name) {
  const file = realProgram(ctx, 'claude');
  const version = /(\d+\.\d+\.\d+)/.exec(execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 30_000 }))?.[1];
  const tested = TESTED_VERSIONS.claude;
  const oldest = OLDEST_VERSIONS.claude;
  const judgement = compareVersions(version, oldest) < 0 ? 'too-old' : compareVersions(version, tested) > 0 ? 'newer' : 'tested';
  const device = await launchOnReal(ctx, name, realEnv(file));
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, name), PASSWORD);

  const status = Object.values(await ctx.ui.invoke(device, 'provider_status', { signIn: false })).find((s) => s.program === 'claude');
  ctx.checkEqual(
    { path: status?.path, version: status?.version, testedVersion: status?.testedVersion, oldestVersion: status?.oldestVersion, judgement: status?.judgement },
    { path: file, version, testedVersion: tested, oldestVersion: oldest, judgement },
    `Settings, AI sees Claude Code ${version} against the supported ${oldest} to ${tested}`,
  );
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitForText(device, 'Chat with Claude');
  await send(ctx, device, 'Reply with only: ok');

  if (judgement === 'too-old') {
    const needs = `Conduit needs Claude Code ${oldest} or newer, and this computer has ${version}.`;
    await ctx.ui.waitFor(async () => (await ctx.ui.bodyText(device)).includes(needs), { label: 'the too-old message', timeoutMs: 60_000 });
    const text = await ctx.ui.bodyText(device);
    ctx.check(text.includes('To update, run `claude update` in a terminal, then start the chat again.'), 'the message says how to update');
    ctx.checkEqual(chatStarts(await spawns(ctx, device), file).length, 0, 'no Claude chat process started');
    ctx.checkEqual((await chatState(device))?.status ?? null, null, 'the header shows no state, as for a chat not started');
    ctx.checkEqual((await ctx.ui.invoke(device, 'chat_list')).chats, [], 'the refused chat is not kept in the chat list');
    await ctx.shot(device, 'claude-real-too-old');
    ctx.step(`Claude Code ${version} refused: ${needs}`);
    return;
  }

  await replyAnsweringOnce(ctx, device, 1);
  const first = await chatState(device);
  checkNoErrorNotes(ctx, first);
  const notes = first.notes.filter((n) => VERSION_NOTE.test(n));
  ctx.checkEqual(notes.length, judgement === 'newer' ? 1 : 0, `the first chat on ${version} shows the not-tested note ${judgement === 'newer' ? 'once' : 'never'}: ${JSON.stringify(notes)}`);
  if (judgement === 'newer') ctx.check(notes[0].startsWith(`Claude Code ${version} is newer than the version Conduit was tested with (${tested}).`), 'the note names both versions');
  await ctx.shot(device, `claude-real-${judgement}-first-chat`);

  await ctx.ui.clickSelector(device, `${CHAT} button[aria-label="New chat"]`);
  await ctx.ui.waitFor(async () => (await chatState(device))?.agent.length === 0, { label: 'a new empty chat' });
  await send(ctx, device, 'Reply with only: ok');
  await replyAnsweringOnce(ctx, device, 1);
  const second = await chatState(device);
  ctx.checkEqual(second.notes, [], 'the second chat on the same version shows no note');
  if (judgement === 'newer') {
    ctx.check((readDeviceSettings(device).provider_version_notes_shown ?? []).includes(`claude@${version}`), 'the note is remembered as shown for this version');
  }
  ctx.checkEqual(chatStarts(await spawns(ctx, device), file).length, 2, `both chats ran on ${file}`);
  ctx.step(`Claude Code ${version} (${judgement}): two chats ran, ${notes.length} note in the first, none in the second`);
}

/**
 * Stands in for the Mac sleeping with a question open: the chat's Claude process alone is stopped
 * (SIGSTOP) and resumed (SIGCONT), once before the answer and once with the answer given while it is
 * stopped. The question stays, nothing fails, the call waits for the process, then runs.
 */
export async function realSuspendedQuestion(ctx, name) {
  const { device, file } = await openRealChat(ctx, name, 'claude');
  await ctx.flows.addEntry(device, { name: ENTRY(9), entry_type: 'ssh', host: '192.0.2.10', port: 22 });
  await selectOption(device, MODE, 'ask');
  await onHaiku(ctx, device);
  await send(ctx, device, LIST_PROMPT);
  await waitForQuestion(ctx, device);
  const { claude } = claudeProcesses(device, file);
  const resume = () => alive(claude.pid) && process.kill(claude.pid, 'SIGCONT');
  ctx.onClose(`resume Claude ${claude.pid}`, resume);

  process.kill(claude.pid, 'SIGSTOP');
  ctx.check(stateOf(claude.pid).startsWith('T'), `Claude ${claude.pid} is stopped`);
  await pause(SUSPENDED_MS);
  const stopped = await chatState(device);
  ctx.check(stopped.question !== null && stopped.status !== 'ended', 'the question still waits while Claude is stopped');
  checkNoErrorNotes(ctx, stopped);
  process.kill(claude.pid, 'SIGCONT');
  await pause(2_000);
  const resumed = await chatState(device);
  ctx.check(alive(claude.pid) && resumed.question !== null, 'after SIGCONT the same process lives and the question still waits');

  process.kill(claude.pid, 'SIGSTOP');
  await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
  await pause(ANSWERED_WHILE_STOPPED_MS);
  const answered = await chatState(device);
  ctx.check(!answered.tools.some((t) => t.status === 'done'), `nothing ran while Claude was stopped: ${JSON.stringify(answered.tools)}`);
  process.kill(claude.pid, 'SIGCONT');
  await replyAnsweringOnce(ctx, device, 2);
  const after = await chatState(device);
  ctx.check(after.tools.some((t) => t.status === 'done' && /entry_list/.test(t.name)), `the call ran once Claude went on: ${JSON.stringify(after.tools)}`);
  ctx.check((after.agent.at(-1) ?? '').includes(ENTRY(9)), `the reply used the tool's result: ${JSON.stringify(after.agent.at(-1))}`);
  checkNoErrorNotes(ctx, after);
  ctx.checkEqual(claudeProcesses(device, file).claude.pid, claude.pid, 'the same Claude process carried the chat through');
  await ctx.shot(device, 'claude-real-suspended');
  ctx.step('the question waited through two stops of the Claude process; the answer given while stopped ran on resume');
}
