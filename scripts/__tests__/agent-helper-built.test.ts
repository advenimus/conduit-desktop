// @vitest-environment node
// The built agent helper for this computer (npm run build makes it): it serves Conduit's MCP tools
// with no Node.js on the PATH and runs nothing but its own script.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';
import { helperOutputPath } from '../agent-helper/plan.mjs';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..', '..');
const helper = helperOutputPath(root, `${process.platform}-${process.arch}`);
const mcpRequire = createRequire(path.join(root, 'mcp', 'package.json'));
const APP_VERSION = (JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string }).version;
const PATH_WITHOUT_NODE = process.platform === 'win32' ? (process.env.SystemRoot ?? 'C:\\Windows') : '/usr/bin:/bin:/usr/sbin:/sbin';

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe.skipIf(!fs.existsSync(helper))('the built agent helper', () => {
  it("serves Conduit's MCP tools with no Node.js on the PATH, and ignores Node options from its environment", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-agent-helper-'));
    dirs.push(dir);
    const marker = path.join(dir, 'foreign-code-ran');
    const foreign = path.join(dir, 'foreign.cjs');
    fs.writeFileSync(foreign, `require('fs').writeFileSync(${JSON.stringify(marker)}, 'ran');\n`);

    const { Client } = mcpRequire('@modelcontextprotocol/sdk/client/index.js');
    const { StdioClientTransport } = mcpRequire('@modelcontextprotocol/sdk/client/stdio.js');
    const transport = new StdioClientTransport({
      command: helper,
      args: [],
      env: {
        PATH: PATH_WITHOUT_NODE,
        HOME: dir,
        CONDUIT_ENV: 'preview',
        CONDUIT_SOCKET_PATH: path.join(dir, 'no-app.sock'),
        NODE_OPTIONS: `--require ${foreign}`,
      },
      stderr: 'pipe',
    });
    const client = new Client({ name: 'agent-helper-test', version: '1.0.0' });
    try {
      await client.connect(transport);
      const { tools } = await client.listTools();
      expect(tools.map((t: { name: string }) => t.name)).toContain('entry_list');
      expect(client.getServerVersion()).toMatchObject({ name: 'conduit', version: APP_VERSION });
    } finally {
      await client.close();
    }
    expect(fs.existsSync(marker)).toBe(false);
  }, 30_000);

  it('prints the version of the app it ships in', () => {
    const run = spawnSync(helper, ['--version'], { encoding: 'utf8' });
    expect(run.status).toBe(0);
    expect(run.stderr).toBe(`conduit-mcp ${APP_VERSION}\n`);
  });
});
