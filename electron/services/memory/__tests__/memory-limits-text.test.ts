// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { MEMORY_TEXT_MAX } from '../memory-model.js';
import { LOAD_CAP, STALE_DAYS } from '../memory-rank.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(here, '..', '..', '..', '..');
const MCP_LIMITS = path.join(ROOT, 'mcp', 'src', 'memory-limits.ts');
// Loaded by path: the electron build may not compile files from mcp/src.
const mcpLimits = (await import(MCP_LIMITS)) as { MEMORY_TEXT_MAX: number; LOAD_CAP: number; STALE_DAYS: number };

const AGENT_TEXTS = [
  'mcp/src/tools/memory.ts',
  'mcp/src/server-instructions.ts',
  'electron/services/ai/instructions.ts',
  'electron/services/ai/tool-registry-kb.ts',
];

describe('memory limits in what agents are told', () => {
  it('the MCP server states the limits the main process enforces', () => {
    expect(mcpLimits).toMatchObject({ MEMORY_TEXT_MAX, LOAD_CAP, STALE_DAYS });
  });

  it('every agent text takes the limits from the named values, never a written number', () => {
    const written = AGENT_TEXTS.flatMap((file) => {
      const text = fs.readFileSync(path.join(ROOT, file), 'utf-8');
      return [/\b300 characters/, /\b4,000\b/, /\b180 days/].filter((re) => re.test(text)).map((re) => `${file}: ${re.source}`);
    });
    expect(written).toEqual([]);
  });
});
