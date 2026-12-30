// @vitest-environment node
// The Conduit program never runs as plain Node: its runAsNode fuse is off, and no code starts it that
// way. Conduit's MCP server runs in the agent helper, a program of its own.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..', '..');

const SOURCE = /\.(?:ts|tsx|mjs|cjs|js|sh|ps1)$/;
const SKIP_DIRS = new Set(['node_modules', 'dist', '__tests__', 'helper', 'icons', 'redesign']);

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : sourceFiles(full);
    return SOURCE.test(entry.name) ? [full] : [];
  });
}

const rel = (file: string) => path.relative(root, file).split(path.sep).join('/');
const scanned = ['electron', 'src', 'design-system', path.join('mcp', 'src'), 'scripts'].flatMap((dir) => sourceFiles(path.join(root, dir)));
const mainProcess = scanned.filter((file) => rel(file).startsWith('electron/'));

// Files that name the variable without setting it, and why.
const NAMES_RUN_AS_NODE = new Map([
  ['electron/services/mcp-migration.ts', 'recognises outside agents\' entries that started Conduit as Node, to point them at the agent helper'],
]);

describe('the Conduit program never runs as plain Node', () => {
  it('ships with the runAsNode fuse off', () => {
    const config = parse(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')) as { electronFuses: Record<string, boolean> };
    expect(config.electronFuses.runAsNode).toBe(false);
  });

  it('has no code, script or setup command that starts a program with ELECTRON_RUN_AS_NODE', () => {
    expect(scanned.length).toBeGreaterThan(100);
    const offenders = scanned
      .filter((file) => !NAMES_RUN_AS_NODE.has(rel(file)))
      .filter((file) => fs.readFileSync(file, 'utf8').includes('ELECTRON_RUN_AS_NODE'))
      .map(rel);
    expect(offenders).toEqual([]);
    for (const doc of ['README.md', path.join('mcp', 'README.md')]) {
      const file = path.join(root, doc);
      if (fs.existsSync(file)) expect(fs.readFileSync(file, 'utf8'), doc).not.toContain('ELECTRON_RUN_AS_NODE');
    }
  });

  it("never uses child_process.fork in the main process, which would start the Conduit program as Node", () => {
    const fork = /\b(?:child_process|childProcess|cp)\.fork\b|import\s*\{[^}]*\bfork\b[^}]*\}\s*from\s*['"](?:node:)?child_process['"]/;
    expect(mainProcess.filter((file) => fork.test(fs.readFileSync(file, 'utf8'))).map(rel)).toEqual([]);
  });

  it('starts its own program only to open links or at login with no arguments, never to run a script', () => {
    const lines = mainProcess.flatMap((file) =>
      fs.readFileSync(file, 'utf8').split('\n').filter((line) => line.includes('process.execPath')).map((line) => `${rel(file)}: ${line.trim()}`),
    );
    expect(lines.length).toBeGreaterThan(0);
    const allowed = [
      /DefaultProtocolClient\('conduit', process\.execPath/,
      // The Linux autostart entry runs the program itself with no arguments (start-at-login.ts writes only its path).
      /^electron\/ipc\/tray-system\.ts: execPath: process\.execPath,$/,
    ];
    for (const line of lines) expect(allowed.some((rule) => rule.test(line)), line).toBe(true);
  });
});
