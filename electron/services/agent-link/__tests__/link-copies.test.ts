// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAIN_DIR = path.join(here, '..');
const MCP_DIR = path.join(here, '..', '..', '..', '..', 'mcp', 'src', 'agent-link');

describe('agent link rules shared with the agent helper', () => {
  it.each(['link-proof.ts', 'link-file.ts', 'line-reader.ts'])('%s is the helper copy byte for byte (copy mcp/src/agent-link over it after any change)', (file) => {
    expect(fs.readFileSync(path.join(MAIN_DIR, file), 'utf-8')).toBe(fs.readFileSync(path.join(MCP_DIR, file), 'utf-8'));
  });
});
