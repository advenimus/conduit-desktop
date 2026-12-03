// @vitest-environment node
// Conduit's entry in the user's ~/.claude.json is rewritten to start this build's MCP server with
// Conduit's own program run as Node.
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

const CURRENT = '/Users/sam/conduit-desktop/mcp/dist/index.js';
const OLD = '/Users/sam/Github/conduit/mcp/dist/index.js';
const THIS_BUILD = {
  type: 'stdio',
  command: process.execPath,
  args: [CURRENT],
  env: { ELECTRON_RUN_AS_NODE: '1', CONDUIT_SOCKET_PATH: '/tmp/conduit-test.sock', CONDUIT_ENV: 'preview' },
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
  it("is rewritten from another build's node command to this build, run by Conduit's own program", () => {
    writeConfig({ mcpServers: { conduit: { type: 'stdio', command: 'node', args: [OLD] } }, projects: { '/p': { mcpServers: { conduit: { command: 'node', args: [OLD] } } } } });
    expect(migrateStaleConduitMcpEntries(CURRENT)).toBe(2);
    const config = readConfig();
    expect(config.mcpServers.conduit).toEqual(THIS_BUILD);
    expect(config.projects['/p'].mcpServers.conduit).toEqual(THIS_BUILD);
  });

  it("is rewritten when another build wrote it with that build's own program", () => {
    writeConfig({ mcpServers: { conduit: { type: 'stdio', command: '/Other/Conduit.app/Contents/MacOS/Conduit', args: [OLD], env: { ELECTRON_RUN_AS_NODE: '1' } } } });
    expect(migrateStaleConduitMcpEntries(CURRENT)).toBe(1);
    expect(readConfig().mcpServers.conduit).toEqual(THIS_BUILD);
  });

  it('is left alone when it already points at this build, and other servers are never touched', () => {
    const mine = { command: 'npx', args: ['some-server'] };
    writeConfig({ mcpServers: { conduit: { command: 'node', args: [CURRENT] }, mine } });
    expect(migrateStaleConduitMcpEntries(CURRENT)).toBe(0);
    expect(readConfig().mcpServers).toEqual({ conduit: { command: 'node', args: [CURRENT] }, mine });
  });
});
