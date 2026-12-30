// @vitest-environment node
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';

interface LogEntry {
  kind: string;
  tool?: string;
  isError?: boolean;
  text?: string;
}
interface StandIn {
  executable: string;
  dir: string;
  state(): { log: LogEntry[] };
  close(): void;
}
const { createClaudeStandIn, createCodexStandIn } = (await import('../provider-stand-ins/stand-in.mjs' as string)) as {
  createClaudeStandIn(opts: { tapes: string[] }): StandIn;
  createCodexStandIn(opts: { tapes: string[] }): StandIn;
};

const REPO = path.resolve(__dirname, '..', '..');
const cleanups: Array<() => void> = [];
afterEach(() => {
  for (const c of cleanups.splice(0)) c();
});

/** An MCP server whose `probe` tool answers with the variables it was started with that matter here. */
function probeServer(dir: string): string {
  const file = path.join(dir, 'probe-server.mjs');
  fs.writeFileSync(file, `
import { createRequire } from 'node:module';
const require = createRequire(${JSON.stringify(path.join(REPO, 'mcp', 'package.json'))});
const { McpServer } = require('@modelcontextprotocol/sdk/server/mcp.js');
const { StdioServerTransport } = require('@modelcontextprotocol/sdk/server/stdio.js');
const server = new McpServer({ name: 'probe', version: '1.0.0' });
server.tool('probe', async () => ({ content: [{ type: 'text', text: JSON.stringify({
  token: process.env.CONDUIT_AGENT_TOKEN ?? null, socket: process.env.CONDUIT_SOCKET_PATH ?? null, stray: process.env.STRAY_VAR ?? null,
}) }] }));
await server.connect(new StdioServerTransport());
`);
  return file;
}

function workFolder(): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'cv-terminal-stand-in-')));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

/** Runs the stand-in with no arguments in `cwd`, as a terminal chat does, types `lines`, and waits for it to end. */
async function runInTerminal(standIn: StandIn, cwd: string, env: Record<string, string>, lines: string[]) {
  const child = spawn(standIn.executable, [], { cwd, env: { PATH: process.env.PATH ?? '', HOME: cwd, ...env }, stdio: ['pipe', 'pipe', 'pipe'] });
  let out = '';
  child.stdout.on('data', (c) => { out += c; });
  child.stderr.on('data', (c) => { out += c; });
  for (const line of lines) {
    const calls = standIn.state().log.filter((e) => e.kind === 'tool-call').length;
    child.stdin.write(`${line}\n`);
    if (line.startsWith('call ')) await vi.waitFor(() => expect(standIn.state().log.filter((e) => e.kind === 'tool-call').length).toBe(calls + 1), { timeout: 15_000 });
  }
  child.stdin.end('exit\n');
  await new Promise((resolve) => child.on('exit', resolve));
  return out;
}

const calls = (s: StandIn) => s.state().log.filter((e) => e.kind === 'tool-call').map((e) => ({ tool: e.tool, isError: e.isError, text: JSON.parse(e.text as string) }));

describe('the provider stand-ins in a terminal pane', () => {
  it('Claude starts the server in its folder\'s .mcp.json with its own environment and that server\'s, and calls a tool on request', async () => {
    const standIn = createClaudeStandIn({ tapes: ['mode-ask'] });
    cleanups.push(() => standIn.close());
    const cwd = workFolder();
    const server = { command: process.execPath, args: [probeServer(cwd)], env: { CONDUIT_SOCKET_PATH: '/tmp/test.sock' } };
    fs.writeFileSync(path.join(cwd, '.mcp.json'), JSON.stringify({ mcpServers: { conduit: server } }));

    const out = await runInTerminal(standIn, cwd, { CONDUIT_AGENT_TOKEN: 'token-1', STRAY_VAR: 'inherited' }, ['call probe {}']);
    expect(out).toContain('Claude stand-in in a terminal');
    expect(calls(standIn)).toEqual([{ tool: 'probe', isError: false, text: { token: 'token-1', socket: '/tmp/test.sock', stray: 'inherited' } }]);
    const start = standIn.state().log.find((e) => e.kind === 'terminal');
    expect(start).toMatchObject({ cwd, envNames: expect.arrayContaining(['CONDUIT_AGENT_TOKEN', 'STRAY_VAR']) });
    expect(JSON.stringify(standIn.state().log.filter((e) => e.kind !== 'tool-call'))).not.toContain('token-1');
  });

  it('Codex starts the server in .codex/config.toml with only basic variables, the config\'s and those it names in env_vars', async () => {
    const standIn = createCodexStandIn({ tapes: ['stream-reply'] });
    cleanups.push(() => standIn.close());
    const cwd = workFolder();
    fs.mkdirSync(path.join(cwd, '.codex'));
    fs.writeFileSync(path.join(cwd, '.codex', 'config.toml'), [
      '[mcp_servers.conduit]',
      `command = ${JSON.stringify(process.execPath)}`,
      `args = [${JSON.stringify(probeServer(cwd))}]`,
      'env_vars = ["CONDUIT_AGENT_TOKEN"]',
      '',
      '[mcp_servers.conduit.env]',
      'CONDUIT_SOCKET_PATH = "/tmp/codex.sock"',
      '',
    ].join('\n'));

    await runInTerminal(standIn, cwd, { CONDUIT_AGENT_TOKEN: 'token-2', STRAY_VAR: 'not passed' }, ['not a command', 'call probe {}']);
    expect(calls(standIn)).toEqual([{ tool: 'probe', isError: false, text: { token: 'token-2', socket: '/tmp/codex.sock', stray: null } }]);
  });

  it('says so when its folder holds no Conduit server', async () => {
    const standIn = createClaudeStandIn({ tapes: ['mode-ask'] });
    cleanups.push(() => standIn.close());
    await runInTerminal(standIn, workFolder(), {}, ['call entry_list {}']);
    expect(standIn.state().log.filter((e) => e.kind === 'tool-call')).toEqual([
      { kind: 'tool-call', tool: 'entry_list', isError: true, text: 'no Conduit MCP server is configured in this folder' },
    ]);
  });
});
