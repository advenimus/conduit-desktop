// A terminal chat in the Chat tab, on the provider stand-ins: its program runs in a terminal pane, and
// typing `call <tool> <json>` there makes the stand-in call Conduit's tool through the MCP server the
// app configured, as the provider's own program would.

import { invoke } from './ui.mjs';

export const TERMINAL_CHAT = '[data-cv-terminal-chat]';

export function processGone(pid) {
  try {
    process.kill(pid, 0);
    return false;
  } catch (err) {
    return err.code === 'ESRCH';
  }
}

/** The terminal chat's pane id, once its program runs. */
export function terminalSession(device) {
  return device.page.evaluate((css) => document.querySelector(`${css} [data-agent-session]`)?.getAttribute('data-agent-session') ?? null, TERMINAL_CHAT);
}

/** Types `line` and Enter into the terminal chat, as the user would at its prompt. */
export function typeInTerminal(device, sessionId, line) {
  return invoke(device, 'terminal_write', { sessionId, data: [...Buffer.from(`${line}\r`)] });
}

export const terminalStarts = (standIns) => standIns.claude.state().log.filter((e) => e.kind === 'terminal');
const toolCalls = (standIns) => standIns.claude.state().log.filter((e) => e.kind === 'tool-call');

/** Types `call <tool> <args>` into the terminal chat and waits for the stand-in to log the answer. */
export async function callFromTerminal(ctx, device, standIns, sessionId, tool, args = {}) {
  const before = toolCalls(standIns).length;
  await typeInTerminal(device, sessionId, `call ${tool} ${JSON.stringify(args)}`);
  return ctx.waitFor(() => toolCalls(standIns)[before] ?? null, { timeoutMs: 60_000, label: `the terminal chat's ${tool} call ends` });
}

/** Opens the Chat tab's terminal chat and waits until its program runs; returns its pane id. */
export async function startTerminalChat(ctx, device) {
  await ctx.ui.clickSelector(device, '[data-tabbar] [data-cv-tab="__chat__"]');
  await ctx.ui.clickText(device, 'Start in a terminal instead', { exact: true });
  return ctx.ui.waitFor(() => terminalSession(device), { label: 'the terminal chat runs its program' });
}
