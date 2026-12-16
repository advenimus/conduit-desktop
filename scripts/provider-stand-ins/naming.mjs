// How the stand-ins answer the one-shot run that names a chat (`claude -p ...`, `codex exec ...`). It
// is never recorded and uses no recorded process: the reply is built from the message, so a test knows
// the title it gets. A run started with anything that could reach a tool, an MCP server, the user's own
// settings or a saved session fails loudly, as a chat started without Conduit's options does.

import { parseLaunchArgs } from './claude/launch.mjs';

const HOLD_POLL_MS = 50;
const TITLE_WORDS = 5;

/** The title the app shows once a stand-in named a chat whose first message is `message`. */
export function standInTitle(message) {
  const words = String(message).match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
  return `${words.slice(0, TITLE_WORDS).join(' ')} (named)`;
}

/** The stand-in's reply: the title quoted and with a closing period, as a small model may write it. */
export function standInNamingReply(message) {
  return `"${standInTitle(message)}."`;
}

/** Why a `claude -p` naming run is not the safe one; [] when it is. */
export function claudeNamingProblems(args) {
  const flags = parseLaunchArgs(args);
  const problems = [];
  if (flags.get('tools') !== '') problems.push('it was not started with no tools (--tools "")');
  if (flags.get('setting-sources') !== '') problems.push('it loads settings of the user (--setting-sources is not "")');
  if (!flags.has('strict-mcp-config') || flags.has('mcp-config')) problems.push('it may start an MCP server (--strict-mcp-config with no --mcp-config)');
  if (!flags.has('no-session-persistence')) problems.push('it saves a session (no --no-session-persistence)');
  if (flags.get('output-format') !== 'json') problems.push('it does not answer in JSON');
  if (!flags.has('model')) problems.push('it names no model');
  if (args.some((a) => /dangerously|allowed-?tools|resume|continue/i.test(a))) problems.push('it allows tools or opens a session');
  return problems;
}

/** Why a `codex exec` naming run is not the safe one; [] when it is. */
export function codexNamingProblems(args) {
  const problems = [];
  for (const flag of ['--ephemeral', '--ignore-user-config', '--ignore-rules', '--json']) if (!args.includes(flag)) problems.push(`it was started without ${flag}`);
  const sandbox = args[args.indexOf('--sandbox') + 1];
  if (sandbox !== 'read-only') problems.push(`its sandbox is ${JSON.stringify(sandbox)}, not read-only`);
  const disabled = args.flatMap((a, i) => (args[i - 1] === '--disable' ? [a] : []));
  for (const feature of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'hooks']) if (!disabled.includes(feature)) problems.push(`it leaves ${feature} on`);
  if (!args.includes('agents.enabled=false')) problems.push('it leaves sub-agents on');
  if (args.some((a) => /mcp_servers|dangerously|full-auto|workspace-write|--add-dir/.test(a))) problems.push('it may reach an MCP server or write files');
  if (args.at(-1) !== '-') problems.push('it does not read the message from its input');
  return problems;
}

export async function readInput() {
  let text = '';
  for await (const chunk of process.stdin) text += chunk;
  return text;
}

/**
 * With `holdName`, each naming reply waits until the scenario releases it (oldest first), so it can act
 * while the name is being made. `updateState` takes the run's place in line.
 */
export async function waitWhileNameHeld(readState, updateState, log) {
  if (readState().holdName !== true) return;
  const ticket = updateState((s) => {
    s.namesHeld = (s.namesHeld ?? 0) + 1;
  }).namesHeld;
  log({ kind: 'name-held' });
  while ((readState().namesReleased ?? 0) < ticket) await new Promise((resolve) => setTimeout(resolve, HOLD_POLL_MS));
}
