// A chat on the Claude stand-in, in Full auto, whose agent works in a local shell through real MCP
// calls. Everyday commands run without a question; one that deletes files waits for the user, names the
// kind of risk and shows the whole command, also when the line was typed in parts. Everything happens on
// files this scenario made, in a folder of the run.

import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { pendingQuestions } from './approval-flows.mjs';
import { connectChatServer } from './mcp.mjs';
import { vaultAt } from './scenario-helpers.mjs';
import { allowFullAuto } from './settings-flows.mjs';
import { selectChatMode } from './ui-forms.mjs';

const CHAT = '[data-cv-chat]';
const MESSAGE_BOX = `${CHAT} textarea[aria-label="Message"]`;
const SEND = `${CHAT} button[aria-label="Send"]`;
const CARD = `${CHAT} [data-cv-chat-question]`;
const DELETES_FILES = 'This deletes files, so it always asks.';
const NO_WAY_AROUND = 'Do not try it another way';

function card(device) {
  return device.page.evaluate((css) => {
    const shown = document.querySelector(css);
    return shown && { text: shown.innerText, buttons: [...shown.querySelectorAll('button')].map((b) => b.textContent.trim()) };
  }, CARD);
}

async function chatInFullAuto(ctx, device) {
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await selectChatMode(device, 'full_auto');
  await ctx.ui.typeInto(device, MESSAGE_BOX, 'Remember the word APPLE. Reply ok.');
  await ctx.ui.clickSelector(device, SEND);
  await ctx.ui.waitFor(() => device.page.evaluate((chat) => {
    const root = document.querySelector(chat);
    return root?.querySelectorAll('[data-cv-chat-agent]').length === 1 && root.querySelector('[data-cv-chat-status]')?.getAttribute('data-cv-chat-status') === 'ready';
  }, CHAT), { label: 'the chat reply' });
}

/** Starts the agent's call and waits for its question in the chat; the call is still running when this returns. */
async function askedAbout(ctx, device, call) {
  const outcome = call().then((value) => ({ ok: true, value }), (err) => ({ ok: false, error: String(err?.message ?? err) }));
  const [question, shown] = await ctx.ui.waitFor(async () => {
    const [waiting] = await pendingQuestions(device);
    const seen = await card(device);
    return waiting && seen ? [waiting, seen] : null;
  }, { label: 'the question in the chat' });
  return { question, card: shown, outcome };
}

/** Deny opens the note box first, so it takes a second click. */
async function answer(ctx, device, asked, label) {
  await ctx.ui.clickText(device, label, { exact: true, selector: `${CARD} button` });
  if (label === 'Deny') await ctx.ui.clickText(device, label, { exact: true, selector: `${CARD} button` });
  return asked.outcome;
}

export async function riskyCommandsAsk(ctx) {
  const standIns = ctx.providerStandIns({ claude: ['fork-rewind'], claudeExposeMcpConfig: true });
  const device = await ctx.launchDevice('ap14', { env: standIns.env, settings: { external_agent_mode: undefined } });
  await ctx.flows.enterLocalMode(device);
  await ctx.flows.createVault(device, vaultAt(ctx, 'ap14'), randomUUID());
  const folder = path.join(device.root, 'risky-commands');
  fs.mkdirSync(folder);
  const file = path.join(folder, 'old-report.txt');
  fs.writeFileSync(file, 'made by the risky commands scenario\n');

  await allowFullAuto(device);
  await chatInFullAuto(ctx, device);
  const [init] = standIns.claude.state().log.filter((l) => l.kind === 'init');
  const agent = await connectChatServer(device, init.mcpServersWithEnv.conduit);
  const { session_id: shell } = await agent.callTool('local_shell_create', {});
  const run = (command) => agent.callTool('terminal_execute', { connection_id: shell, command });
  const type = (keys) => agent.callTool('terminal_send_keys', { connection_id: shell, keys, wait_ms: 500 });

  await run(`cd "${folder}" && ls && cat old-report.txt`);
  ctx.checkEqual(await pendingQuestions(device), [], 'in Full auto everyday commands run without a question');

  const command = `rm "${file}"`;
  const first = await askedAbout(ctx, device, () => run(command));
  ctx.check(fs.existsSync(file), 'the file is still there while the question waits');
  ctx.checkEqual([first.question.kind, first.question.choices, first.question.detail?.reason], ['always_ask', ['once', 'deny'], 'deletes_files'], 'a delete asks in Full auto, Once or Deny only, as a risky command');
  ctx.checkEqual(first.card.buttons, ['Deny', 'Allow once'], 'the card offers Deny and Allow once, not "This asset"');
  ctx.check(first.card.text.includes(DELETES_FILES), `the card names the kind of risk: ${JSON.stringify(first.card.text)}`);
  ctx.check(first.card.text.includes(command), 'the card shows the whole command');
  await ctx.shot(device, 'risky-command-card');
  const denied = await answer(ctx, device, first, 'Deny');
  ctx.check(!denied.ok && denied.error.includes(NO_WAY_AROUND), `a denied agent is told not to try another way: ${JSON.stringify(denied).slice(0, 240)}`);
  ctx.check(fs.existsSync(file), 'Deny left the file');
  ctx.step('Full auto: ls and cat ran; rm waited, named the risk, and Deny left the file');

  await type(command);
  ctx.checkEqual(await pendingQuestions(device), [], 'typing a line without Enter asks nothing');
  const typed = await askedAbout(ctx, device, () => type('\\r'));
  ctx.check(typed.card.text.includes(`${command} [Enter]`) && typed.card.text.includes(DELETES_FILES), `the Enter that would send it asks, with the whole gathered line: ${JSON.stringify(typed.card.text)}`);
  await ctx.shot(device, 'risky-typed-line-card');
  await answer(ctx, device, typed, 'Deny');
  await type('\\x03');
  ctx.check(fs.existsSync(file), 'Deny kept Enter from the terminal');

  await type('rm ');
  const together = await askedAbout(ctx, device, () => run(`"${file}"`));
  ctx.check(together.card.text.includes(`rm \n"${file}"`) && together.card.text.includes(DELETES_FILES), `text typed without Enter and the command after it are checked together, and both are shown: ${JSON.stringify(together.card.text)}`);
  await answer(ctx, device, together, 'Deny');
  await type('\\x03');
  ctx.check(fs.existsSync(file), 'Deny left the file again');
  ctx.step('a line typed in parts asked before the part that sends it, also when a command follows');

  const allowed = await askedAbout(ctx, device, () => run(command));
  const ran = await answer(ctx, device, allowed, 'Allow once');
  ctx.check(ran.ok && !fs.existsSync(file), `Allow once ran it: ${JSON.stringify(ran).slice(0, 240)}`);
  const other = path.join(folder, 'other.txt');
  fs.writeFileSync(other, 'made by the risky commands scenario\n');
  const next = await askedAbout(ctx, device, () => run(`rm "${other}"`));
  await answer(ctx, device, next, 'Deny');
  ctx.check(fs.existsSync(other), 'Allow once covered that one command: the next delete asked again');
  ctx.checkEqual(await pendingQuestions(device), [], 'no question is left waiting');
  ctx.checkEqual(standIns.claude.state().diverged, null, 'the chat matched the recording');
  ctx.step('Allow once deleted that file; the next delete asked again');
}
