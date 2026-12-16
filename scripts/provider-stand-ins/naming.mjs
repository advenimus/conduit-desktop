// How the stand-ins answer the one-shot run that names a chat (`claude -p ...`, `codex exec ...`). It
// is never recorded and uses no recorded process: the reply is built from the message, so a test knows
// the title it gets. A run started with anything that could reach a tool, an MCP server, the user's own
// settings or a saved session fails loudly, as a chat started without Conduit's options does.

import { parseLaunchArgs } from './claude/launch.mjs';

const HOLD_POLL_MS = 50;
const TITLE_WORDS = 4;

/** The title the app shows once a stand-in named a chat whose first message is `message`. */
export function standInTitle(message) {
  const words = String(message).match(/[\p{L}\p{N}][\p{L}\p{N}'-]*/gu) ?? [];
  return `Named ${words.slice(0, TITLE_WORDS).join(' ')}`;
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
  if (flags.get('output-format') !== 'stream-json' || !flags.has('verbose')) problems.push('it does not stream every message it makes (stream-json with --verbose)');
  if (!flags.has('model')) problems.push('it names no model');
  if (args.some((a) => /dangerously|allowed-?tools|resume|continue/i.test(a))) problems.push('it allows tools or opens a session');
  return problems;
}

/** The launch of an app-server that names a chat: its own, under the naming permission profile. */
export const CODEX_NAMING_PROFILE_ARG = 'default_permissions="conduit_naming"';

export function isCodexNamingLaunch(args) {
  return args[0] === 'app-server' && args.includes(CODEX_NAMING_PROFILE_ARG);
}

/** Why a naming app-server and its thread/start are not the safe ones; [] when they are. */
export function codexNamingProblems(args, params) {
  const problems = [];
  if (!args.includes('permissions.conduit_naming.filesystem={":root"="deny"}')) problems.push('its permission profile does not deny every path');
  if (params?.ephemeral !== true) problems.push('its thread is not ephemeral');
  if (params?.experimentalRawEvents !== true) problems.push('it does not hear every raw model item');
  if (params?.approvalPolicy !== 'never') problems.push('its thread may ask for approvals');
  if (params?.sandbox !== undefined) problems.push('it names a sandbox, which sets the permission profile aside');
  if (typeof params?.baseInstructions !== 'string') problems.push('it keeps Codex\'s own instructions');
  const config = params?.config ?? {};
  for (const key of ['features.shell_tool', 'features.unified_exec', 'features.apps', 'features.plugins', 'features.hooks', 'agents.enabled']) {
    if (config[key] !== false) problems.push(`it leaves ${key} on`);
  }
  if (Object.entries(config).some(([k, v]) => k.startsWith('mcp_servers.') && !(k.endsWith('.enabled') && v === false))) problems.push('it may start an MCP server');
  return problems;
}

/** A naming run that tries a tool, for a test that the app stops it: the call it makes. */
export const NAMING_TOOL_FILE = '/etc/hosts';

/** How long a naming run that used a tool waits before it answers anyway: long enough for the app to stop it. */
export const NAMING_TOOL_GRACE_MS = 1_000;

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
