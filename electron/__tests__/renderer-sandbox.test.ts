// Every renderer runs in Chromium's sandbox: the app's pages, the menu popups and every web session view.
// A sandboxed preload can require only a few modules, so the shared preload stays a thin IPC bridge.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ELECTRON = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return entry.name === '__tests__' ? [] : sourceFiles(full);
    return /\.c?ts$/.test(entry.name) && !entry.name.endsWith('.test.ts') ? [full] : [];
  });
}

const rel = (file: string) => path.relative(ELECTRON, file).split(path.sep).join('/');
const sources = sourceFiles(ELECTRON).map((file) => ({ file: rel(file), text: fs.readFileSync(file, 'utf8') }));

/** The text of each `webPreferences: { ... }` object, matched brace for brace. */
function webPreferenceBlocks(text: string): string[] {
  const blocks: string[] = [];
  for (const match of text.matchAll(/webPreferences:\s*\{/g)) {
    let depth = 0;
    const start = match.index + match[0].length - 1;
    for (let i = start; i < text.length; i++) {
      if (text[i] === '{') depth++;
      if (text[i] === '}' && --depth === 0) {
        blocks.push(text.slice(start, i + 1));
        break;
      }
    }
  }
  return blocks;
}

// Modules Electron's sandboxed preload loader can require.
const SANDBOXED_PRELOAD_MODULES = new Set(['electron', 'events', 'timers', 'url']);

describe('renderer sandbox', () => {
  it('turns the sandbox on for the whole app before it is ready', () => {
    const main = sources.find((s) => s.file === 'main.ts')?.text ?? '';
    const enable = main.search(/^app\.enableSandbox\(\);$/m);
    expect(enable).toBeGreaterThan(0);
    expect(enable).toBeLessThan(main.indexOf('app.whenReady()'));
  });

  it('sets sandbox: true in every window and view the app creates', () => {
    const blocks = sources.flatMap(({ file, text }) => webPreferenceBlocks(text).map((block) => ({ file, block })));
    expect(blocks.map((b) => b.file).sort()).toEqual(
      ['ipc/menu.ts', 'main.ts', 'main.ts', 'services/overlay/overlay-manager.ts', 'services/web/manager.ts', 'services/web/session-host-window.ts'],
    );
    for (const { file, block } of blocks) {
      expect(block, file).toMatch(/\bsandbox:\s*true\b/);
      expect(block, file).not.toMatch(/\bnodeIntegration:\s*true\b/);
      expect(block, file).not.toMatch(/\bcontextIsolation:\s*false\b/);
    }
  });

  it('never turns the sandbox off', () => {
    expect(sources.filter(({ text }) => /\bsandbox:\s*false\b|no-sandbox|disable-renderer-sandbox/.test(text)).map((s) => s.file)).toEqual([]);
  });

  it('gives the shared preload only modules a sandboxed preload can require', () => {
    const preloads = sources.filter(({ file }) => /preload/.test(file));
    expect(preloads.map((p) => p.file)).toEqual(['preload.cts']);
    const imported = [...preloads[0].text.matchAll(/(?:from\s+|require\()\s*['"]([^'"]+)['"]/g)].map((m) => m[1]);
    expect(imported.length).toBeGreaterThan(0);
    expect(imported.filter((name) => !SANDBOXED_PRELOAD_MODULES.has(name))).toEqual([]);
  });
});
