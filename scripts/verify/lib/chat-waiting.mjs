// The waiting messages of the chat in front, read and worked as a person does: real mouse clicks where a
// button is drawn, real keys in the message box. Used by the waiting scenarios of the chats suite.

import fs from 'node:fs';
import path from 'node:path';
import { vaultAt } from './scenario-helpers.mjs';
import { selectChatMode } from './ui-forms.mjs';

export const CHAT = '[data-cv-chat]';
export const CHAT_TAB = '[data-tabbar] [data-cv-tab="__chat__"]';
const BOX = `${CHAT} textarea[aria-label="Message"]`;
const LIST = `${CHAT} [data-cv-chat-waiting]`;
const QUESTION = `${CHAT} [data-cv-chat-question]`;
export const STOP = `${CHAT} button[aria-label="Stop"]`;
/** Long enough for a message that should not go to have gone: the stand-ins answer at once. */
const QUIET_MS = 1200;

/** Clicks with the mouse what is drawn at the matching element's middle; waits until it is still, on and uncovered. */
export async function press(ctx, device, selector, { text = null, nth = 0, button = 'left' } = {}) {
  let last = null;
  const at = await ctx.ui.waitFor(async () => {
    const box = await device.page.evaluate(({ selector, text, nth }) => {
      const el = [...document.querySelectorAll(selector)].filter((e) => e.getClientRects().length > 0 && (text === null || e.innerText.trim() === text))[nth];
      if (!el || el.disabled || el.getAttribute('aria-disabled') === 'true') return null;
      el.scrollIntoView({ block: 'nearest' });
      const r = el.getBoundingClientRect();
      const x = r.x + r.width / 2;
      const y = r.y + r.height / 2;
      const hit = document.elementFromPoint(x, y);
      return hit && el.contains(hit) ? { x, y } : null;
    }, { selector, text, nth });
    const still = box !== null && last !== null && box.x === last.x && box.y === last.y;
    last = box;
    return still ? box : null;
  }, { intervalMs: 60, label: `${device.name}: ${text ?? selector} to click` });
  await device.page.mouse.click(at.x, at.y, { button });
}

/** Types in the message box, after a click in it. */
export async function type(ctx, device, text) {
  await press(ctx, device, BOX);
  await device.page.keyboard.type(text);
}

export const boxText = (device) => device.page.evaluate((css) => document.querySelector(css)?.value ?? null, BOX);

/** The list over the message box: null when nothing waits. */
export function waiting(device) {
  return device.page.evaluate((css) => {
    const list = document.querySelector(css);
    if (!list) return null;
    return {
      state: list.getAttribute('data-cv-chat-waiting'),
      words: list.innerText,
      rows: [...list.querySelectorAll('[data-cv-chat-waiting-row]')].map((row) => {
        const buttons = [...row.querySelectorAll('button')].filter((b) => b.hasAttribute('aria-describedby'));
        return {
          text: document.getElementById(buttons[0].getAttribute('aria-describedby')).textContent,
          state: row.getAttribute('data-cv-chat-waiting-row'),
          words: row.innerText,
          on: buttons.filter((b) => !b.disabled && b.getAttribute('aria-disabled') !== 'true').map((b) => b.getAttribute('aria-label') ?? b.innerText.trim()),
        };
      }),
    };
  }, LIST);
}

/** The list in one line, `held: first (waiting), second (unsure)`; null when nothing waits. */
export async function waitingLine(device) {
  const list = await waiting(device);
  return list && `${list.state}: ${list.rows.map((r) => `${r.text} (${r.state})`).join(', ')}`;
}

export async function waitForWaiting(ctx, device, line) {
  let seen;
  try {
    await ctx.ui.waitFor(async () => {
      seen = await waitingLine(device);
      return seen === line;
    }, { timeoutMs: 15_000, intervalMs: 80, label: `the waiting list "${line}"` });
  } catch (err) {
    throw new Error(`${err.message}; it reads "${seen}"`);
  }
}

/** Sends with Enter while the agent works, and sees the message join the list and leave the box. */
export async function addWaiting(ctx, device, text) {
  const before = (await waiting(device))?.rows.length ?? 0;
  await type(ctx, device, text);
  await device.page.keyboard.press('Enter');
  await ctx.ui.waitFor(async () => (await waiting(device))?.rows.length === before + 1, { intervalMs: 80, label: `"${text}" on the waiting list` });
  ctx.checkEqual(await boxText(device), '', `Enter took "${text}" out of the box`);
}

/** Presses `button` in the list's row of the message `text`. */
export async function pressInRow(ctx, device, text, button) {
  const nth = await ctx.ui.waitFor(async () => {
    const at = (await waiting(device))?.rows.findIndex((r) => r.text === text) ?? -1;
    return at === -1 ? null : at + 1;
  }, { label: `the waiting message "${text}"` });
  const buttons = `${LIST} li:nth-child(${nth}) button`;
  await (button === 'Send now' ? press(ctx, device, buttons, { text: button }) : press(ctx, device, `${buttons}[aria-label="${button}"]`));
}

/** What the chat shows, top to bottom: `you:`, `tool:`, `agent:` and `note:` lines. */
export function story(device) {
  return device.page.evaluate((chat) => {
    const names = { 'data-cv-chat-user': 'you', 'data-cv-chat-tool': 'tool', 'data-cv-chat-agent': 'agent', 'data-cv-chat-note': 'note' };
    const attributes = Object.keys(names);
    return [...document.querySelectorAll(attributes.map((n) => `${chat} [${n}]`).join(','))].flatMap((el) => {
      const attribute = attributes.find((n) => el.hasAttribute(n));
      if (names[attribute] === 'tool') return [`tool: ${el.getAttribute(attribute)}`];
      const copy = el.cloneNode(true);
      copy.querySelectorAll('[data-cv-chat-tool], [data-cv-chat-thinking]').forEach((n) => n.remove());
      const text = copy.textContent.trim();
      return text === '' ? [] : [`${names[attribute]}: ${text}`];
    });
  }, CHAT);
}

export const chatStatus = (device) => device.page.evaluate((chat) => document.querySelector(`${chat} [data-cv-chat-status]`)?.getAttribute('data-cv-chat-status') ?? null, CHAT);

/** Records, in the main process, each chat event and each change of a waiting list sent to the window; called again, it starts over. */
export function record(ctx, device) {
  return ctx.ui.mainEval(device, (electron) => {
    const again = globalThis.__cvWaitingLog !== undefined;
    globalThis.__cvWaitingLog = [];
    if (again) return;
    const contents = electron.BrowserWindow.getAllWindows()[0].webContents;
    const send = contents.send.bind(contents);
    contents.send = (channel, ...args) => {
      if (channel === 'chat:event') globalThis.__cvWaitingLog.push({ event: args[0].event });
      if (channel === 'chat:queue') globalThis.__cvWaitingLog.push({ list: args[0] });
      return send(channel, ...args);
    };
  }, undefined, { label: 'record the chat events and the waiting lists' });
}

export const recorded = (ctx, device) => ctx.ui.mainEval(device, () => globalThis.__cvWaitingLog, undefined, { label: 'read the recorded events' });

/** How each reply ended since `record`, in order. */
export const outcomes = async (ctx, device) => (await recorded(ctx, device)).filter((r) => r.event?.type === 'turn_ended').map((r) => r.event.outcome);

/** Waits until `replies` replies ended since `record` and the chat is ready. */
export function waitForReplies(ctx, device, replies) {
  return ctx.ui.waitFor(async () => (await outcomes(ctx, device)).length === replies && (await chatStatus(device)) === 'ready', { label: `${replies} ended replies in a chat that is ready` });
}

/** The agent gets nothing more by itself. */
export async function staysQuiet(ctx, received, message) {
  const before = received();
  await ctx.sleep(QUIET_MS);
  ctx.checkEqual(received(), before, message);
}

function filesUnder(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true }).map((f) => path.join(dir, String(f))) : [];
}

const wordsOf = (content) => (typeof content === 'string' ? content : (content ?? []).filter((b) => b.type === 'text').map((b) => b.text).join(''));

/** The words of each user message in the Claude stand-in's session file, in order: what the agent has. */
export function claudeReceived(standIns) {
  const [file] = filesUnder(path.join(standIns.claude.configDir, 'projects')).filter((f) => f.endsWith('.jsonl'));
  if (!file) return [];
  return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)).flatMap((entry) => {
    if (entry.attachment?.type === 'queued_command') return [`mid-reply: ${wordsOf(entry.attachment.prompt)}`];
    const words = entry.type === 'user' ? wordsOf(entry.message.content) : '';
    return words === '' || words.startsWith('[Request interrupted') ? [] : [words];
  });
}

/** The words of each message the Codex stand-in was sent, in order. One steered into a turn it dropped is there too. */
export function codexReceived(standIns) {
  return standIns.codex.state().log.filter((e) => e.kind === 'client' && ['turn/start', 'turn/steer'].includes(e.method)).map((e) => `${e.method === 'turn/steer' ? 'mid-reply: ' : ''}${wordsOf(e.params.input)}`);
}

/** The Chat tab of a new device, on `provider`, asking about every tool call. */
export async function openChat(ctx, name, provider, standIns, password) {
  const device = await ctx.launchDevice(name, { env: standIns.env });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, name), password);
  await showNewChat(ctx, device, provider);
  return device;
}

/** The Chat tab of a device with a vault open, on a new chat of `provider` that asks about every tool call. */
export async function showNewChat(ctx, device, provider) {
  await ctx.ui.clickSelector(device, CHAT_TAB);
  await ctx.ui.waitForText(device, 'Chat with Claude');
  if (provider === 'Codex') {
    await ctx.ui.clickText(device, 'Codex', { exact: true, selector: '[data-cv-chat-provider-choice] button' });
    await ctx.ui.waitForText(device, 'Chat with Codex');
  }
  await selectChatMode(device, 'ask');
  await record(ctx, device);
}

/** Sends `text` in a chat that is free and waits for the agent's question, which keeps the reply running. */
export async function askUntilQuestion(ctx, device, text) {
  await type(ctx, device, text);
  await device.page.keyboard.press('Enter');
  await ctx.ui.waitFor(() => ctx.ui.exists(device, QUESTION), { label: 'the question that keeps the reply running' });
}

export const allowOnce = (ctx, device) => press(ctx, device, `${QUESTION} button`, { text: 'Allow once' });

/** The sealed files of waiting messages this device keeps. */
export const waitingFiles = (device) => filesUnder(path.join(device.dataDir, 'chats', 'saved')).filter((f) => f.endsWith('.waiting'));
