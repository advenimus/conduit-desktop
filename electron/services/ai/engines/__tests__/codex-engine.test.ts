// @vitest-environment node
// The chat panel's Codex engine runs Codex chats on the user's own Codex, here a stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ChatEngineEvent } from '../engine.js';
import { standInServerScript, startsWithoutNodeOnPath } from '../../__tests__/tool-server-start.js';

interface CodexStandIn {
  executable: string;
  state(): { diverged: string | null; log: Array<Record<string, any>> };
  close(): void;
}
const { createCodexStandIn } = (await import('../../../../../scripts/provider-stand-ins/stand-in.mjs' as string)) as {
  createCodexStandIn(opts: { tapes: string[] }): CodexStandIn;
};

const machine = vi.hoisted(() => ({ env: {} as Record<string, string>, home: '', dataDir: '' }));
vi.mock('electron', () => ({ app: { isPackaged: false } }));
vi.mock('../../../env-config.js', () => ({
  getSocketPath: () => '/tmp/conduit-test.sock',
  getEnvConfig: () => ({ environment: 'preview' }),
  getDataDir: () => machine.dataDir,
}));
vi.mock('../../../../ipc/settings.js', () => ({ readSettings: () => ({}), writeSettings: () => {} }));
vi.mock('../../providers/provider-check.js', async (original) => {
  const real = await original<typeof import('../../providers/provider-check.js')>();
  return { ...real, findInstall: (program: 'claude' | 'codex') => real.findInstall(program, { env: machine.env, home: machine.home, systemFolders: [] }) };
});

const { CodexEngine } = await import('../codex-engine.js');
const { EngineManager } = await import('../engine-manager.js');

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function engineOn(tapes: string[], mcpPath = '/app/mcp/dist/index.js') {
  const s = createCodexStandIn({ tapes });
  cleanups.push(() => s.close());
  machine.home = tempDir('cv-codex-home-');
  machine.dataDir = tempDir('cv-codex-data-');
  machine.env = { PATH: path.dirname(s.executable), HOME: machine.home };
  const manager = new EngineManager();
  manager.setMcpServerPath(mcpPath);
  const engine = new CodexEngine(manager);
  cleanups.push(() => engine.dispose());
  return { engine, s };
}

describe('the Codex chat engine', () => {
  it('streams a reply into the chat and then says it is done', async () => {
    const { engine, s } = engineOn(['stream-reply']);
    const session = await engine.createSession();
    const events: ChatEngineEvent[] = [];
    await engine.sendMessage(session.id, 'SAY slow150 Hello', (e) => events.push(e));
    const text = events.filter((e) => e.type === 'text_delta').map((e) => (e as { content: string }).content).join('');
    expect(text).toBe('Hello from the stand-in model, streamed in parts. ');
    expect(events.at(-1)).toEqual({ type: 'done' });
    expect(session).toMatchObject({ engineType: 'codex', externalId: expect.any(String) });
    expect(s.state().diverged).toBeNull();
  });

  it('runs in its own folder whatever folder it is given, and writes no project config there', async () => {
    const { engine, s } = engineOn(['stream-reply']);
    const project = tempDir('cv-user-project-');
    const session = await engine.createSession({ workingDirectory: project });
    await engine.sendMessage(session.id, 'hello', () => {});
    const [start] = s.state().log.filter((e) => e.method === 'thread/start');
    expect(start.params.cwd).toBe(path.join(machine.dataDir, 'codex-chat'));
    expect(fs.readdirSync(project)).toEqual([]);
    expect(fs.readdirSync(path.join(machine.dataDir, 'codex-chat'))).toEqual([]);
  });

  it('serves two chats from one Codex app-server, each with its own reply', async () => {
    const { engine, s } = engineOn(['two-chats-at-once']);
    const a = await engine.createSession();
    const b = await engine.createSession();
    const texts: Record<string, string> = { a: '', b: '' };
    const collect = (key: 'a' | 'b') => (e: ChatEngineEvent) => {
      if (e.type === 'text_delta') texts[key] += e.content;
    };
    await Promise.all([engine.sendMessage(a.id, 'alpha', collect('a')), engine.sendMessage(b.id, 'bravo', collect('b'))]);
    expect(texts.a.trim()).toBe('alpha one two three four five six seven eight');
    expect(texts.b.trim()).toBe('bravo one two three four five six seven eight');
    expect(s.state().log.filter((e) => e.kind === 'launch')).toHaveLength(1);
  });

  it('gives Codex a tool server that starts with no Node.js on the PATH', async () => {
    const script = standInServerScript();
    cleanups.push(script.remove);
    const { engine, s } = engineOn(['stream-reply'], script.file);
    const session = await engine.createSession();
    await engine.sendMessage(session.id, 'SAY slow150 Hello', () => {});
    const [start] = s.state().log.filter((e) => e.method === 'thread/start');
    const server = start.params.config['mcp_servers.conduit_app'];
    // The stand-in's log hides every value of the server's environment.
    expect(startsWithoutNodeOnPath({ command: server.command, args: server.args })).toBe('started');
  });
});
