// Starts a tool server config the way Claude Code and Codex do, with the PATH an app opened from
// Finder or the Dock gets: no Node.js on it.
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const PATH_WITHOUT_NODE = '/usr/bin:/bin:/usr/sbin:/sbin';

/** A script that stands in for Conduit's MCP server and only says it started. */
export function standInServerScript(): { file: string; remove(): void } {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-tool-server-'));
  const file = path.join(dir, 'index.js');
  fs.writeFileSync(file, "process.stdout.write('started');\n");
  return { file, remove: () => fs.rmSync(dir, { recursive: true, force: true }) };
}

export function startsWithoutNodeOnPath(server: { command: string; args?: string[]; env?: Record<string, string> }): string {
  const run = spawnSync(server.command, server.args ?? [], {
    env: { PATH: PATH_WITHOUT_NODE, HOME: os.tmpdir(), ...server.env },
    encoding: 'utf-8',
    timeout: 15_000,
  });
  if (run.error) return `failed to start: ${run.error.message}`;
  return run.stdout;
}
