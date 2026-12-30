// The stand-ins' terminal mode: what runs when Conduit starts `claude` or `codex` with no arguments
// in a terminal pane (a terminal chat). It does what the real program does with Conduit's tools: it
// reads the project MCP config Conduit wrote in its working folder, starts that server the way the
// program would (Claude Code hands it its own environment plus the config's; Codex only a few basic
// variables, the config's and those named in env_vars), and calls a tool when a line
// `call <tool> <json arguments>` is typed. Every start and call goes to the state file, with variable
// values hidden. It never contacts a provider.

import fs from 'node:fs';
import path from 'node:path';
import readline from 'node:readline';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const mcpRequire = createRequire(path.join(REPO, 'mcp', 'package.json'));

const NAMES = { claude: 'Claude', codex: 'Codex' };
const CLIENT_NAMES = { claude: 'claude-code', codex: 'codex-mcp-client' };
const CODEX_BASE_ENV = ['HOME', 'LOGNAME', 'PATH', 'SHELL', 'USER', 'TMPDIR', 'LANG', 'LC_ALL'];

// Conduit writes strings and string arrays only, as JSON (a subset of TOML).
const tomlValue = (raw) => JSON.parse(raw.trim());

/** The `conduit` server in the `.codex/config.toml` Conduit writes (its own small, fixed layout). */
function codexServer(file) {
  const server = { env: {}, env_vars: [] };
  let table = null;
  for (const line of fs.readFileSync(file, 'utf8').split('\n')) {
    const header = /^\[(.+)\]$/.exec(line.trim());
    if (header) {
      table = header[1];
      continue;
    }
    const pair = /^([A-Za-z0-9_]+)\s*=\s*(.+)$/.exec(line.trim());
    if (!pair) continue;
    if (table === 'mcp_servers.conduit') server[pair[1]] = tomlValue(pair[2]);
    if (table === 'mcp_servers.conduit.env') server.env[pair[1]] = tomlValue(pair[2]);
  }
  return server;
}

function pick(env, names) {
  return Object.fromEntries(names.filter((n) => env[n] !== undefined).map((n) => [n, env[n]]));
}

/** The command, args and environment the program would start Conduit's MCP server with, or null. */
export function conduitServerLaunch(program, cwd, env = process.env) {
  if (program === 'claude') {
    const file = path.join(cwd, '.mcp.json');
    if (!fs.existsSync(file)) return null;
    const server = JSON.parse(fs.readFileSync(file, 'utf8')).mcpServers?.conduit;
    if (!server) return null;
    return { command: server.command, args: server.args ?? [], env: { ...env, ...server.env } };
  }
  const file = path.join(cwd, '.codex', 'config.toml');
  if (!fs.existsSync(file)) return null;
  const server = codexServer(file);
  return { command: server.command, args: server.args ?? [], env: { ...pick(env, CODEX_BASE_ENV), ...server.env, ...pick(env, server.env_vars) } };
}

function resultText(result) {
  return (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

export async function runTerminal({ program, log }) {
  const name = NAMES[program];
  const cwd = process.cwd();
  log({ kind: 'terminal', pid: process.pid, cwd, envNames: Object.keys(process.env).sort() });
  process.stdout.write(`${name} stand-in in a terminal. Type: call <tool> <json arguments>\r\n> `);

  let client = null;
  async function connect() {
    if (client) return client;
    const launch = conduitServerLaunch(program, cwd);
    if (!launch) throw new Error('no Conduit MCP server is configured in this folder');
    const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');
    log({ kind: 'mcp-start', command: launch.command, args: launch.args, envNames: Object.keys(launch.env).sort() });
    const next = new Client({ name: CLIENT_NAMES[program], version: '1.0.0' });
    await next.connect(new StdioClientTransport({ command: launch.command, args: launch.args, env: launch.env, cwd, stderr: 'ignore' }));
    client = next;
    return client;
  }

  async function call(tool, args) {
    try {
      const result = await (await connect()).callTool({ name: tool, arguments: args }, undefined, { timeout: 10 * 60_000 });
      const text = resultText(result);
      log({ kind: 'tool-call', tool, isError: result.isError === true, text });
      process.stdout.write(`${result.isError ? 'error' : 'ok'}: ${text.slice(0, 200)}\r\n> `);
    } catch (err) {
      log({ kind: 'tool-call', tool, isError: true, text: String(err?.message ?? err) });
      process.stdout.write(`error: ${err?.message ?? err}\r\n> `);
    }
  }

  const lines = readline.createInterface({ input: process.stdin, terminal: false });
  for await (const line of lines) {
    const command = /^call\s+(\S+)\s*(.*)$/.exec(line.trim());
    if (line.trim() === 'exit') break;
    if (!command) {
      process.stdout.write('> ');
      continue;
    }
    let args = {};
    try {
      args = command[2] ? JSON.parse(command[2]) : {};
    } catch {
      process.stdout.write('error: the arguments are not JSON\r\n> ');
      continue;
    }
    await call(command[1], args);
  }
  await client?.close().catch(() => {});
  process.exit(0);
}
