// The command line the Agent SDK starts Claude Code with, and the checks that the host started the
// stand-in the way the recording's Claude Code was started.

const BOOLEAN_FLAGS = new Set([
  'verbose', 'strict-mcp-config', 'include-partial-messages', 'include-hook-events', 'fork-session', 'await-initialize',
  'no-session-persistence', 'continue', 'allow-dangerously-skip-permissions', 'debug', 'session-mirror',
  'managed-settings-in-initialize',
]);

/** `--name value`, `--name=value` and bare boolean flags, into a Map. Repeated flags keep every value. */
export function parseLaunchArgs(args) {
  const flags = new Map();
  const add = (name, value) => flags.set(name, [...(flags.get(name) ?? []), value]);
  for (let i = 0; i < args.length; i++) {
    const arg = args[i];
    if (!arg.startsWith('--')) continue;
    const eq = arg.indexOf('=');
    if (eq !== -1) add(arg.slice(2, eq), arg.slice(eq + 1));
    else if (BOOLEAN_FLAGS.has(arg.slice(2))) add(arg.slice(2), true);
    else add(arg.slice(2), args[++i]);
  }
  return {
    has: (name) => flags.has(name),
    get: (name) => flags.get(name)?.at(-1),
  };
}

function settingsFrom(flags, init) {
  if (init?.settings !== undefined) return typeof init.settings === 'string' ? JSON.parse(init.settings) : init.settings;
  const raw = flags.get('settings');
  if (raw === undefined) return {};
  try {
    return JSON.parse(raw);
  } catch {
    return {};
  }
}

/** The MCP server names the host configured, from the initialize request or --mcp-config. */
export function hostMcpServers(flags, init) {
  if (init?.mcpServers && typeof init.mcpServers === 'object') return Object.keys(init.mcpServers);
  const raw = flags.get('mcp-config');
  if (raw === undefined) return [];
  try {
    return Object.keys(JSON.parse(raw).mcpServers ?? {});
  } catch {
    return [];
  }
}

/**
 * Every way the host's launch differs from the recording's (header.options and permissionMode), as
 * sentences. The recordings were all made with the options a Conduit chat must use.
 */
export function launchDifferences(header, flags, init, { asksHost }) {
  const options = String(header.options ?? '');
  const problems = [];
  if (options.includes('settingSources []') && flags.get('setting-sources') !== '') {
    problems.push('the recording loaded no settings (settingSources: []), the host did not pass an empty settingSources');
  }
  if (options.includes('tools []') && flags.get('tools') !== '') {
    problems.push('the recording had no built-in tools (tools: []), the host did not pass an empty tools list');
  }
  if (options.includes('strictMcpConfig') && !flags.has('strict-mcp-config')) {
    problems.push('the recording used strictMcpConfig: true, the host did not');
  }
  if (options.includes('disableClaudeAiConnectors') && settingsFrom(flags, init).disableClaudeAiConnectors !== true) {
    problems.push('the recording set settings.disableClaudeAiConnectors: true, the host did not');
  }
  if (header.permissionMode && (flags.get('permission-mode') ?? 'default') !== header.permissionMode) {
    problems.push(`the recording used permissionMode "${header.permissionMode}", the host used "${flags.get('permission-mode')}"`);
  }
  if (asksHost && flags.get('permission-prompt-tool') !== 'stdio') {
    problems.push('the recording asks the host about tool calls through canUseTool, the host gave no canUseTool');
  }
  return problems;
}
