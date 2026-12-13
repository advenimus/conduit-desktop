// Chat scenarios on the owner's real Claude Code and Codex, for the opt-in real-providers suite. They
// use the owner's own sign-in and a little of their plan, so they run only when the suite is named.
// The device keeps its own home and data; only the provider programs start with the real home
// (lib/real-provider-home.mjs), so they find the sign-in the owner made on this computer.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { CheckError } from './context.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { restartDevice } from './trust-flows.mjs';
import { selectOption } from './ui-forms.mjs';

const PASSWORD = 'verify-real-providers-password-1';
const REPLY_MS = 180_000;
const MAX_QUESTIONS = 4;

export const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
export const QUESTION_CARD = `${CHAT} [data-cv-chat-question]`;
export const MODE = `${CHAT} select[aria-label="Approval mode"]`;
export const VERSION_NOTE = /is newer than the version Conduit was tested with/;

const PROVIDERS = {
  claude: {
    name: 'Claude',
    chatStart: (s) => s.args.includes('stream-json'),
    signedIn(file) {
      const out = execFileSync(file, ['auth', 'status', '--json'], { encoding: 'utf8', timeout: 30_000 });
      return JSON.parse(out).loggedIn === true;
    },
    signIn: 'claude auth login',
  },
  codex: {
    name: 'Codex',
    chatStart: (s) => s.args[0] === 'app-server',
    signedIn(file) {
      try {
        execFileSync(file, ['login', 'status'], { encoding: 'utf8', timeout: 30_000, stdio: 'pipe' });
        return true;
      } catch {
        return false;
      }
    },
    signIn: 'codex login',
  },
};

/** Names another copy of the program to run instead of the installed one, for example an older version. */
const CHOSEN = { claude: 'CONDUIT_VERIFY_CLAUDE', codex: 'CONDUIT_VERIFY_CODEX' };

/**
 * The chosen copy (CONDUIT_VERIFY_CLAUDE or CONDUIT_VERIFY_CODEX), else the installed program's full
 * path, looked up as the app does: PATH, then the installers' folders. The device gets the folder of
 * the copy first on its PATH, so the app finds the same one.
 */
function findReal(program) {
  const chosen = process.env[CHOSEN[program]];
  if (chosen) {
    fs.accessSync(chosen, fs.constants.X_OK);
    return path.resolve(chosen);
  }
  const home = os.homedir();
  const known = { claude: ['.local/bin', '.claude/local', '.npm-global/bin'], codex: ['.local/bin', '.npm-global/bin', '.cargo/bin'] }[program];
  const folders = [...(process.env.PATH ?? '').split(':').filter(Boolean), ...known.map((d) => path.join(home, d)), '/opt/homebrew/bin', '/usr/local/bin'];
  for (const folder of folders) {
    const file = path.join(folder, program);
    try {
      fs.accessSync(file, fs.constants.X_OK);
      if (!fs.realpathSync(file).includes(`${path.sep}provider-stand-ins${path.sep}`)) return file;
    } catch {
      // not in this folder
    }
  }
  return null;
}

/** The real program, signed in, or a failure that says what the owner must do. */
export function realProgram(ctx, program) {
  const p = PROVIDERS[program];
  const file = findReal(program);
  if (!file) throw new CheckError(`Check failed: ${p.name} is not installed on this computer`);
  if (!p.signedIn(file)) {
    throw new CheckError(`Check failed: ${p.name} is not signed in on this computer. Run \`${p.signIn}\`, then run this scenario again`);
  }
  const version = execFileSync(file, ['--version'], { encoding: 'utf8', timeout: 30_000 }).trim();
  ctx.step(`${p.name} at ${file}: ${version}, signed in`);
  return file;
}

/** Codex's session files (`~/.codex/sessions/<y>/<m>/<d>/*.jsonl`) changed since `since`. */
function codexSessionsSince(since) {
  const root = path.join(os.homedir(), '.codex', 'sessions');
  if (!fs.existsSync(root)) return [];
  return fs.readdirSync(root, { recursive: true })
    .map((rel) => path.join(root, String(rel)))
    .filter((file) => file.endsWith('.jsonl') && fs.statSync(file).mtimeMs >= since);
}

/** Session files the real programs write for the device's chat folders, removed when the scenario ends. */
function removeProviderLeftovers(ctx, device) {
  const since = Date.now();
  const roots = [device.root, fs.realpathSync(device.root)];
  const markers = roots.map((r) => r.replace(/[^A-Za-z0-9]/g, '-'));
  ctx.onClose(`remove ${device.name}'s provider sessions`, () => {
    const projects = path.join(os.homedir(), '.claude', 'projects');
    if (fs.existsSync(projects)) {
      for (const name of fs.readdirSync(projects)) {
        if (markers.some((m) => name.includes(m))) fs.rmSync(path.join(projects, name), { recursive: true, force: true });
      }
    }
    for (const file of codexSessionsSince(since)) {
      const head = fs.readFileSync(file, 'utf8').split('\n', 1)[0];
      if (roots.some((r) => head.includes(r))) fs.rmSync(file, { force: true });
    }
  });
}

export function realEnv(file) {
  return { CV_REAL_PROVIDER_HOME: os.homedir(), PATH: `${path.dirname(file)}:${process.env.PATH ?? ''}` };
}

export async function launchOnReal(ctx, name, env) {
  const device = await ctx.launchDevice(name, { env });
  const on = await ctx.ui.mainEval(
    device,
    () => !process.env.CV_PROVIDER_STAND_INS && ['spawn', 'spawnSync', 'execFile', 'execFileSync'].every((n) => process.getBuiltinModule('node:child_process')[n].name === 'startWithRealHome'),
    undefined,
    { label: 'check the real-provider switch' },
  );
  if (on !== true) throw new CheckError(`Check failed: ${name} came up without the launcher's real-provider switch`);
  removeProviderLeftovers(ctx, device);
  return device;
}

/** A device on the real program with a vault open, the Chat tab shown and the provider picked. */
export async function openRealChat(ctx, name, program) {
  const file = realProgram(ctx, program);
  const env = realEnv(file);
  const device = await launchOnReal(ctx, name, env);
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, name), PASSWORD);
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  if (program === 'codex') await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
  await ctx.ui.waitForText(device, `Chat with ${PROVIDERS[program].name}`);
  return { device, file, env };
}

export function chatState(device) {
  return device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    if (!root) return null;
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
      tools: [...root.querySelectorAll('[data-cv-chat-tool]')].map((el) => ({ status: el.getAttribute('data-cv-chat-tool'), name: el.querySelector('summary')?.innerText.trim() ?? '' })),
      question: root.querySelector('[data-cv-chat-question]')?.innerText ?? null,
    };
  }, CHAT);
}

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

export async function send(ctx, device, text) {
  await ctx.ui.typeInto(device, MESSAGE_BOX, text);
  await ctx.ui.clickSelector(device, SEND);
}

/** Waits for reply number `replies`; each question asked on the way is answered Once. Returns the questions. */
export async function replyAnsweringOnce(ctx, device, replies) {
  const questions = [];
  await ctx.ui.waitFor(async () => {
    const s = await chatState(device);
    if (s?.question) {
      if (questions.length >= MAX_QUESTIONS) throw new CheckError(`Check failed: the agent asked more than ${MAX_QUESTIONS} questions`);
      questions.push(s.question);
      await ctx.ui.clickText(device, 'Allow once', { exact: true, selector: `${QUESTION_CARD} button` });
      return false;
    }
    return s?.agent.length === replies && s.status === 'ready';
  }, { label: `reply ${replies} in the chat`, timeoutMs: REPLY_MS, intervalMs: 500 });
  return questions;
}

export function checkNoErrorNotes(ctx, state) {
  const other = state.notes.filter((n) => !VERSION_NOTE.test(n));
  ctx.checkEqual(other, [], 'no error or note in the chat, other than the newer-version note');
}

export async function checkRealStarts(ctx, device, program, file) {
  const starts = (await ctx.ui.mainEval(device, () => globalThis.__cvProviderSpawns, undefined, { label: 'read provider starts' })) ?? [];
  const chats = starts.filter((s) => s.program === program && PROVIDERS[program].chatStart(s));
  ctx.check(chats.length >= 1 && chats.every((s) => s.realHome === true && s.command === file), `the chat ran the real ${PROVIDERS[program].name} at ${file}: ${JSON.stringify(chats.map((s) => s.command))}`);
}

/** A message gets a reply that streams in parts, from the real program. */
export async function realReplyStreams(ctx, program, name) {
  const { device, file } = await openRealChat(ctx, name, program);
  await recordChatEvents(ctx, device);
  await send(ctx, device, 'Count from 1 to 40 in words, separated by commas, and write nothing else.');
  await replyAnsweringOnce(ctx, device, 1);
  const state = await chatState(device);
  checkNoErrorNotes(ctx, state);
  const events = (await ctx.ui.mainEval(device, () => globalThis.__cvChatEvents, undefined, { label: 'read the chat events' })).map((e) => e.event);
  const deltas = events.filter((e) => e.type === 'text_delta');
  ctx.check(deltas.length > 1, `the reply arrived in ${deltas.length} parts`);
  ctx.check(/forty/i.test(state.agent[0] ?? ''), `the reply counted to forty: ${JSON.stringify((state.agent[0] ?? '').slice(-80))}`);
  await checkRealStarts(ctx, device, program, file);
  await ctx.shot(device, `${program}-real-reply`);
  ctx.step(`${PROVIDERS[program].name} replied in ${deltas.length} parts`);
}

/** In Ask mode a tool call asks in the chat, Once lets it run, and the reply uses its result. */
export async function realToolCallAsks(ctx, program, name) {
  const { device, file } = await openRealChat(ctx, name, program);
  await ctx.flows.addEntry(device, { name: 'real-provider-check-01', entry_type: 'ssh', host: '192.0.2.10', port: 22 });
  await selectOption(device, MODE, 'ask');
  await send(ctx, device, "Use Conduit's entry_list tool once to list the entries in my vault, then reply with only the name of the entry you found. Use no other tool.");
  const questions = await replyAnsweringOnce(ctx, device, 1);
  const state = await chatState(device);
  ctx.check(questions.length >= 1, `the tool call asked in the chat first: ${JSON.stringify(questions.map((q) => q.slice(0, 120)))}`);
  ctx.check(state.tools.some((t) => t.status === 'done' && /entry_list/.test(t.name)), `entry_list ran after Once: ${JSON.stringify(state.tools)}`);
  ctx.check((state.agent[0] ?? '').includes('real-provider-check-01'), `the reply used the tool's result: ${JSON.stringify(state.agent[0])}`);
  checkNoErrorNotes(ctx, state);
  await checkRealStarts(ctx, device, program, file);
  await ctx.shot(device, `${program}-real-tool-call`);
  ctx.step(`${PROVIDERS[program].name} asked ${questions.length} time(s), and ran entry_list after Once`);
}

/** The chat is saved encrypted, is back after a quit and restart, and Continue carries it on. */
export async function realSavedAndReopens(ctx, program, name) {
  const { device, env } = await openRealChat(ctx, name, program);
  await send(ctx, device, 'Remember the word MANGO. Reply with only: ok');
  await replyAnsweringOnce(ctx, device, 1);
  const before = await chatState(device);

  const dir = path.join(device.dataDir, 'chats', 'saved');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.chat'));
  ctx.checkEqual(files.length, 1, 'one saved chat file');
  ctx.check(!fs.readFileSync(path.join(dir, files[0]), 'latin1').includes('MANGO'), 'no word of the chat is on disk in the clear');

  const restarted = await restartDevice(ctx, device, { env });
  await ctx.flows.waitForScreen(restarted, 'hub');
  await ctx.flows.openVault(restarted, vaultAt(ctx, name), PASSWORD, { expect: 'unlocked' });
  await ctx.ui.clickSelector(restarted, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.agent.length === 1, { label: 'the saved chat in the Chat tab' });
  const reopened = await chatState(restarted);
  ctx.checkEqual({ user: reopened.user, agent: reopened.agent }, { user: before.user, agent: before.agent }, 'the chat is back after the restart, from its saved file');
  ctx.checkEqual(reopened.status, 'ended', 'the chat shows it no longer runs');

  await ctx.ui.clickSelector(restarted, `${CHAT} [data-cv-chat-continue] button`);
  await ctx.ui.waitFor(async () => (await chatState(restarted))?.status === 'ready', { label: 'the chat open again', timeoutMs: REPLY_MS });
  await send(ctx, restarted, 'Which word did I ask you to remember? Reply with the word only.');
  await replyAnsweringOnce(ctx, restarted, 2);
  const after = await chatState(restarted);
  ctx.check(/mango/i.test(after.agent[1] ?? ''), `after Continue the agent still knows the word: ${JSON.stringify(after.agent[1])}`);
  checkNoErrorNotes(ctx, after);
  await ctx.shot(restarted, `${program}-real-continued`);
  ctx.step(`${PROVIDERS[program].name} chat reopened after a restart and carried on: ${JSON.stringify(after.agent)}`);
}
