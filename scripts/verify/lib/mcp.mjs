// A stdio MCP client for one device: spawns the agent helper (mcp/helper/) against that device's socket.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { REPO } from './run-context.mjs';
import { helperOutputPath } from '../../agent-helper/plan.mjs';
import { redact } from './redact.mjs';
import { withTimeout } from './ui.mjs';

const mcpRequire = createRequire(path.join(REPO, 'mcp', 'package.json'));

const CALL_TIMEOUT_MS = 60_000;

export class McpToolError extends Error {
  constructor(tool, text) {
    super(`MCP tool ${tool} returned an error: ${text.slice(0, 500)}`);
    this.name = 'McpToolError';
    this.tool = tool;
    this.text = text;
  }
}

function resultText(result) {
  return (result?.content ?? []).filter((c) => c.type === 'text').map((c) => c.text).join('\n');
}

function parse(text) {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
}

/**
 * The variables the MCP server gets, built from nothing like an outside program's would be: no
 * variable of the harness reaches it besides PATH (the SDK adds only HOME, LOGNAME, PATH, SHELL,
 * TERM and USER under these).
 */
export function mcpServerEnv(device, parentEnv = process.env) {
  return {
    PATH: parentEnv.PATH ?? '',
    HOME: device.home,
    CONDUIT_ENV: 'preview',
    CONDUIT_SOCKET_PATH: device.socketPath,
  };
}

/** The PATH of an app opened from Finder or the Dock: no Node.js on it. */
const PATH_WITHOUT_NODE = '/usr/bin:/bin:/usr/sbin:/sbin';

/**
 * Starts the MCP server config the app handed a provider (`command` and `args`) the way the provider
 * would, with no Node.js on the PATH, against `device`, and lists its tools. The stand-ins' logs hide
 * env values, so the known ones are filled back in. Returns the tool count.
 */
export async function startServerWithoutNode(device, server) {
  const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');
  const env = {
    PATH: PATH_WITHOUT_NODE,
    HOME: device.home,
    CONDUIT_ENV: 'preview',
    CONDUIT_SOCKET_PATH: device.socketPath,
  };
  const logFile = device.run.logPath(`${device.name}.mcp-no-node.log`);
  const transport = new StdioClientTransport({ command: server.command, args: server.args ?? [], cwd: device.root, env, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk) => fs.appendFileSync(logFile, redact(chunk.toString())));
  const client = new Client({ name: 'conduit-verify-no-node', version: '1.0.0' });
  try {
    await withTimeout(client.connect(transport), 30_000, `${device.name}: start the chat's MCP server with no Node.js on PATH`);
    const { tools } = await withTimeout(client.listTools(), 30_000, `${device.name}: list the chat server's tools`);
    return tools.length;
  } finally {
    await client.close().catch(() => {});
  }
}

/** The agent helper the device's app hands its chats and agents: the one under its launcher/mcp link. */
export function deviceAgentHelper(device) {
  return helperOutputPath(path.join(device.root, 'launcher'), `${process.platform}-${process.arch}`);
}

/**
 * Connects an MCP client to `device` (it must be running), through the same agent helper the app
 * hands its chats and agents. It runs from the device's launcher/mcp link, so no Conduit build's
 * stale-MCP reaper matches it. Returns {listTools, callTool, callToolRaw, close, serverPid}.
 */
export async function connectMcp(device, { clientName = 'conduit-verify' } = {}) {
  const helper = deviceAgentHelper(device);
  if (!fs.existsSync(helper)) throw new Error(`Agent helper not built: ${helper} is missing (run buildForRun first)`);
  return connectServer(device, { command: helper, args: [], env: mcpServerEnv(device) }, { clientName, logName: `${device.name}.mcp.log` });
}

/**
 * Connects an MCP client to the tool server config a chat's provider was handed (`command`, `args` and the
 * real `env`, session token included, as a stand-in that exposes its MCP config logs it). Its calls are the
 * chat's own agent's. The token only works while that chat's provider process is alive.
 */
export function connectChatServer(device, server, { clientName = 'conduit-chat-agent' } = {}) {
  return connectServer(device, { command: server.command, args: server.args ?? [], env: server.env ?? {} }, { clientName, logName: `${device.name}.mcp-chat.log` });
}

async function connectServer(device, { command, args, env }, { clientName, logName }) {
  const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');
  const logFile = device.run.logPath(logName);
  const transport = new StdioClientTransport({ command, args, cwd: device.root, env, stderr: 'pipe' });
  transport.stderr?.on('data', (chunk) => fs.appendFileSync(logFile, redact(chunk.toString())));
  // The app names agents after the MCP client, so promo footage can show "claude-code" as Claude Code.
  const client = new Client({ name: clientName, version: '1.0.0' });
  await withTimeout(client.connect(transport), 30_000, `${device.name}: MCP connect`);
  const unregister = device.run.onCleanup(`close MCP client for ${device.name}`, () => client.close());

  async function callToolRaw(name, args = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
    const result = await withTimeout(client.callTool({ name, arguments: args }), timeoutMs, `${device.name}: MCP ${name}`);
    const text = resultText(result);
    fs.appendFileSync(logFile, `${redact(`[call] ${name} -> ${result.isError ? 'error' : 'ok'}: ${text.slice(0, 400)}`)}\n`);
    return { isError: result.isError === true, text, data: parse(text), result };
  }

  return {
    client,
    serverPid: transport.pid,
    async listTools() {
      const { tools } = await withTimeout(client.listTools(), 30_000, `${device.name}: MCP listTools`);
      return tools;
    },
    callToolRaw,
    /** Parsed JSON of the tool's text content (or the text). Throws McpToolError when isError. */
    async callTool(name, args, opts) {
      const res = await callToolRaw(name, args, opts);
      if (res.isError) throw new McpToolError(name, res.text);
      return res.data;
    },
    close: unregister,
  };
}
