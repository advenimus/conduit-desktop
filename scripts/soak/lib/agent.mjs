// An outside agent for the soak: an MCP client that starts the test copy's own packaged agent helper,
// the program Claude Code or Codex would start, against the copy's socket.

import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import { redact } from '../../verify/lib/redact.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const mcpRequire = createRequire(path.join(REPO, 'mcp', 'package.json'));
const CALL_TIMEOUT_MS = 60_000;

function withTimeout(promise, ms, label) {
  let timer;
  return Promise.race([
    promise.finally(() => clearTimeout(timer)),
    new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error(`${label} timed out after ${ms / 1000} s`)), ms);
    }),
  ]);
}

export async function connectAgent({ helper, home, socketPath, cwd, logFile, name }) {
  const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
  const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');
  const transport = new StdioClientTransport({
    command: helper,
    args: [],
    cwd,
    env: { PATH: '/usr/bin:/bin:/usr/sbin:/sbin', HOME: home, CONDUIT_ENV: 'preview', CONDUIT_SOCKET_PATH: socketPath },
    stderr: 'pipe',
  });
  transport.stderr?.on('data', (chunk) => fs.appendFileSync(logFile, redact(chunk.toString())));
  const client = new Client({ name, version: '1.0.0' });
  await withTimeout(client.connect(transport), 30_000, `${name}: MCP connect`);

  /** {isError, text, data, images: [{mimeType, bytes}]} */
  async function call(tool, args = {}, { timeoutMs = CALL_TIMEOUT_MS } = {}) {
    const result = await withTimeout(client.callTool({ name: tool, arguments: args }), timeoutMs, `${name}: ${tool}`);
    const content = result.content ?? [];
    const text = content.filter((c) => c.type === 'text').map((c) => c.text).join('\n');
    const images = content.filter((c) => c.type === 'image').map((c) => ({ mimeType: c.mimeType, bytes: Buffer.from(c.data ?? '', 'base64').length }));
    let data = null;
    try {
      data = JSON.parse(text);
    } catch {
      data = null;
    }
    fs.appendFileSync(logFile, `${redact(`[call] ${tool} -> ${result.isError ? 'error' : 'ok'}: ${text.slice(0, 300)}`)}\n`);
    return { isError: result.isError === true, text, data, images };
  }

  return {
    call,
    get pid() {
      return transport.pid;
    },
    close: () => client.close(),
  };
}
