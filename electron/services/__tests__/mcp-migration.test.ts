// @vitest-environment node
// Conduit's entry in the user's ~/.claude.json is rewritten to start this build's MCP server with the
// agent helper, never with the Conduit program run as Node.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const home = vi.hoisted(() => ({ dir: '' }));
vi.mock('node:os', async (original) => {
  const real = await original<typeof import('node:os')>();
  return { ...real, default: { ...real, homedir: () => home.dir }, homedir: () => home.dir };
});
vi.mock('../../ipc-server/server.js', () => ({ getSocketPath: () => '/tmp/conduit-test.sock' }));
vi.mock('../env-config.js', () => ({ getEnvConfig: () => ({ environment: 'preview' }), getDataDir: () => home.dir }));

const { migrateStaleConduitMcpEntries } = await import('../mcp-migration.js');

const HELPER = '/Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp';
const SCRIPT = '/Applications/Conduit.app/Contents/Resources/mcp/dist/index.js';
const OLD = '/Users/sam/Github/conduit/mcp/dist/index.js';
const THIS_BUILD = {
  type: 'stdio',
  command: HELPER,
  args: [],
  env: { CONDUIT_SOCKET_PATH: '/tmp/conduit-test.sock', CONDUIT_ENV: 'preview' },
};

function writeConfig(config: unknown) {
  fs.writeFileSync(path.join(home.dir, '.claude.json'), JSON.stringify(config));
}
function readConfig() {
  return JSON.parse(fs.readFileSync(path.join(home.dir, '.claude.json'), 'utf-8'));
}

beforeEach(() => {
  home.dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-mcp-migration-'));
});
afterEach(() => {
  fs.rmSync(home.dir, { recursive: true, force: true });
});

describe("Conduit's entry in ~/.claude.json", () => {
  it("is rewritten from an old checkout's node command to this build's agent helper", () => {
    writeConfig({ mcpServers: { conduit: { type: 'stdio', command: 'node', args: [OLD] } }, projects: { '/p': { mcpServers: { conduit: { command: 'node', args: [OLD] } } } } });
    expect(migrateStaleConduitMcpEntries(HELPER)).toBe(2);
    const config = readConfig();
    expect(config.mcpServers.conduit).toEqual(THIS_BUILD);
    expect(config.projects['/p'].mcpServers.conduit).toEqual(THIS_BUILD);
  });

  it('is rewritten when it starts a Conduit program as Node, which no longer runs as Node', () => {
    for (const [program, script] of [['/Other/Conduit.app/Contents/MacOS/Conduit', OLD], ['/Applications/Conduit.app/Contents/MacOS/Conduit', SCRIPT]]) {
      writeConfig({ mcpServers: { conduit: { type: 'stdio', command: program, args: [script], env: { ELECTRON_RUN_AS_NODE: '1' } } } });
      expect(migrateStaleConduitMcpEntries(HELPER)).toBe(1);
      expect(readConfig().mcpServers.conduit).toEqual(THIS_BUILD);
    }
  });

  it("is rewritten when it names Conduit's helper or server script inside an AppImage mount, which is gone after quit", () => {
    const stable = '/home/sam/.config/conduit/conduit/agent-helper/conduit-mcp';
    const stableEntry = { ...THIS_BUILD, command: stable };
    for (const entry of [
      { type: 'stdio', command: '/tmp/.mount_ConduiAbC123/resources/agent-helper/conduit-mcp', args: [] },
      { type: 'stdio', command: 'node', args: ['/tmp/.mount_ConduiXyZ789/resources/mcp/dist/index.js'] },
    ]) {
      writeConfig({ mcpServers: { conduit: entry } });
      expect(migrateStaleConduitMcpEntries(stable)).toBe(1);
      expect(readConfig().mcpServers.conduit).toEqual(stableEntry);
    }
  });

  it('leaves an entry naming the mount alone when that is the path this run gives, so it is not rewritten every start', () => {
    const mounted = '/tmp/.mount_ConduiAbC123/resources/agent-helper/conduit-mcp';
    writeConfig({ mcpServers: { conduit: { type: 'stdio', command: mounted, args: [] } } });
    expect(migrateStaleConduitMcpEntries(mounted)).toBe(0);
  });

  it("is left alone when it runs this build's helper or the user's own Node on the shipped server, and other servers are never touched", () => {
    const mine = { command: 'npx', args: ['some-server'] };
    for (const conduit of [THIS_BUILD, { command: 'node', args: [SCRIPT] }]) {
      writeConfig({ mcpServers: { conduit, mine } });
      expect(migrateStaleConduitMcpEntries(HELPER)).toBe(0);
      expect(readConfig().mcpServers).toEqual({ conduit, mine });
    }
  });
});
