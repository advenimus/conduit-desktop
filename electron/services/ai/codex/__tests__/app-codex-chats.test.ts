// @vitest-environment node
// The app's Codex chats run on the user's own Codex, here a stand-in.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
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

const { appCodexChats } = await import('../app-codex-chats.js');

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function tempDir(prefix: string): string {
  const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), prefix)));
  cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}

function chatsOn(tapes: string[], mcpPath: string) {
  const s = createCodexStandIn({ tapes });
  cleanups.push(() => s.close());
  machine.home = tempDir('cv-codex-home-');
  machine.dataDir = tempDir('cv-codex-data-');
  machine.env = { PATH: path.dirname(s.executable), HOME: machine.home };
  const chats = appCodexChats({ get: () => mcpPath });
  cleanups.push(() => chats.dispose());
  return { chats, s };
}

describe('the app Codex chats', () => {
  it('start in their own folder and give Codex a tool server that starts with no Node.js on the PATH', async () => {
    const script = standInServerScript();
    cleanups.push(script.remove);
    const { chats, s } = chatsOn(['stream-reply'], script.file);
    const chat = await chats.start({ model: null, onEvent: () => {} });
    await chat.send('SAY slow150 Hello');
    const [start] = s.state().log.filter((e) => e.method === 'thread/start');
    expect(start.params.cwd).toBe(path.join(machine.dataDir, 'codex-chat'));
    const server = start.params.config['mcp_servers.conduit_app'];
    // The stand-in's log hides every value of the server's environment.
    expect(startsWithoutNodeOnPath({ command: server.command, args: server.args })).toBe('started');
  });
});
