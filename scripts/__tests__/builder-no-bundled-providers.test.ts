// @vitest-environment node
// Conduit runs the user's own Claude Code and Codex. The Agent SDK's per-platform packages each carry
// a whole Claude Code program, so the packaged app must leave them out.
import fs from 'node:fs';
import path from 'node:path';
import { minimatch } from 'minimatch';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..', '..');
const config = parse(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')) as { files: string[] };

/** electron-builder's rule: a file is packed when the last pattern that matches it is not a "!" pattern. */
function packed(file: string): boolean {
  let included = false;
  for (const pattern of config.files) {
    const negated = pattern.startsWith('!');
    if (minimatch(file, negated ? pattern.slice(1) : pattern, { dot: true })) included = !negated;
  }
  return included;
}

const sdkPackage = JSON.parse(fs.readFileSync(path.join(root, 'node_modules', '@anthropic-ai', 'claude-agent-sdk', 'package.json'), 'utf8')) as {
  optionalDependencies: Record<string, string>;
};

describe('the packaged app', () => {
  it("leaves out every platform package of the Agent SDK's own Claude Code", () => {
    const platformPackages = Object.keys(sdkPackage.optionalDependencies).filter((name) => name.startsWith('@anthropic-ai/claude-agent-sdk-'));
    expect(platformPackages.length).toBeGreaterThan(0);
    for (const name of platformPackages) {
      expect(packed(`node_modules/${name}/claude`), name).toBe(false);
      expect(packed(`node_modules/${name}/claude.exe`), name).toBe(false);
      expect(packed(`node_modules/${name}/package.json`), name).toBe(false);
    }
  });

  it('keeps the Agent SDK itself, which drives the user\'s own Claude Code', () => {
    expect(packed('node_modules/@anthropic-ai/claude-agent-sdk/sdk.mjs')).toBe(true);
    expect(packed('node_modules/@anthropic-ai/claude-agent-sdk/package.json')).toBe(true);
    expect(packed('node_modules/@anthropic-ai/sdk/index.js')).toBe(true);
  });

  it('packs no Codex program', () => {
    expect(packed('node_modules/@openai/codex/bin/codex.js')).toBe(false);
  });
});
