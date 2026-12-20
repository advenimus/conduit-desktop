// Film mode of the Claude stand-in (a constructed recording whose header says liveTools: true): steps wait
// their `pause` (ms) so the chat streams at a person's reading pace, `{{name}}` in the recording is replaced
// by values the harness wrote to film-vars.json beside the state file or captured from earlier results, and
// each tool result is the real answer of the host's Conduit MCP server to the recorded call, so a session
// the agent opens is a real session. Only the call the host just allowed runs; the host's pass covers it.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const mcpRequire = createRequire(path.join(REPO, 'mcp', 'package.json'));
const VAR = /\{\{([a-zA-Z0-9_]+)\}\}/g;
const CALL_TIMEOUT_MS = 10 * 60_000;

function mapStrings(value, fn) {
  if (typeof value === 'string') return fn(value);
  if (Array.isArray(value)) return value.map((v) => mapStrings(v, fn));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, mapStrings(v, fn)]));
  return value;
}

function serverConfig(init, flags) {
  let servers = init?.mcpServers;
  if (!servers && flags.get('mcp-config')) servers = JSON.parse(flags.get('mcp-config')).mcpServers;
  const [name, config] = Object.entries(servers ?? {})[0] ?? [];
  if (!config?.command) throw new Error('film mode: the host configured no stdio MCP server');
  return { name, config };
}

export function createLiveTools({ stateFile, init, flags, log }) {
  const varsFile = path.join(path.dirname(stateFile), 'film-vars.json');
  const vars = fs.existsSync(varsFile) ? JSON.parse(fs.readFileSync(varsFile, 'utf8')) : {};
  const uses = new Map();
  let client = null;

  const substitute = (data) => mapStrings(data, (s) => s.replace(VAR, (whole, name) => {
    if (vars[name] === undefined) throw new Error(`film mode: no value for ${whole}`);
    return vars[name];
  }));

  async function connect() {
    if (client) return client;
    const { config } = serverConfig(init, flags);
    const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');
    const next = new Client({ name: 'claude-code', version: '1.0.0' });
    await next.connect(new StdioClientTransport({ command: config.command, args: config.args ?? [], env: { ...process.env, ...(config.env ?? {}) }, cwd: process.cwd(), stderr: 'ignore' }));
    client = next;
    return client;
  }

  async function call(use) {
    const tool = use.name.replace(/^mcp__.+?__/, '');
    const result = await (await connect()).callTool({ name: tool, arguments: use.input }, undefined, { timeout: CALL_TIMEOUT_MS });
    const content = (result.content ?? []).filter((c) => c.type === 'text').map((c) => ({ type: 'text', text: c.text }));
    log({ kind: 'film-call', tool, isError: result.isError === true, text: content.map((c) => c.text).join('\n').slice(0, 400) });
    return { content, isError: result.isError === true };
  }

  function capture(spec, text) {
    for (const [name, field] of Object.entries(spec ?? {})) {
      const match = new RegExp(`"${field}"\\s*:\\s*"([^"]+)"`).exec(text);
      if (!match) throw new Error(`film mode: the result has no ${field} for {{${name}}}: ${text.slice(0, 200)}`);
      vars[name] = match[1];
    }
  }

  return {
    substitute,
    pause: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    async prepare(step) {
      const data = substitute(step.data);
      if (data.type === 'assistant') {
        for (const block of data.message?.content ?? []) if (block.type === 'tool_use') uses.set(block.id, block);
        return data;
      }
      if (data.type !== 'user' || !Array.isArray(data.message?.content)) return data;
      const content = [];
      let toolUseResult = data.tool_use_result;
      for (const block of data.message.content) {
        const use = block.type === 'tool_result' ? uses.get(block.tool_use_id) : undefined;
        if (!use) {
          content.push(block);
          continue;
        }
        const real = await call(use);
        capture(step.live?.capture, real.content.map((c) => c.text).join('\n'));
        content.push({ ...block, content: real.content, ...(real.isError ? { is_error: true } : {}) });
        toolUseResult = real.content;
      }
      return { ...data, message: { ...data.message, content }, tool_use_result: toolUseResult };
    },
  };
}
