// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const here = path.dirname(fileURLToPath(import.meta.url));
const CHAT_COPY = path.join(here, '..', 'key-sequences.ts');
const MCP_COPY = path.join(here, '..', '..', '..', '..', 'mcp', 'src', 'tools', 'terminal-text.ts');

describe('the key escapes a chat reads before the MCP server sends the keys', () => {
  it('are read by the MCP code byte for byte (copy mcp/src/tools/terminal-text.ts over it after any change)', () => {
    expect(fs.readFileSync(CHAT_COPY, 'utf-8')).toBe(fs.readFileSync(MCP_COPY, 'utf-8'));
  });
});
