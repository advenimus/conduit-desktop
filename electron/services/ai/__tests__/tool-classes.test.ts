// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TOOL_CLASSES, toolCallClass } from '../tool-classes.js';
import { TOOL_REGISTRY } from '../tool-registry.js';

const here = path.dirname(fileURLToPath(import.meta.url));
const MAIN_COPY = path.join(here, '..', 'tool-classes.ts');
const MCP_COPY = path.join(here, '..', '..', '..', '..', 'mcp', 'src', 'tool-classes.ts');
// Loaded by path: the electron build may not compile files from mcp/src.
const mcpTable = (await import(MCP_COPY)) as typeof import('../tool-classes.js');

describe('tool classes in the main process', () => {
  it('is the MCP table byte for byte (copy mcp/src/tool-classes.ts over it after any change)', () => {
    expect(fs.readFileSync(MAIN_COPY, 'utf-8')).toBe(fs.readFileSync(MCP_COPY, 'utf-8'));
  });

  it('gives every tool the same class as the MCP process', () => {
    expect(Object.keys(TOOL_CLASSES).sort()).toEqual(TOOL_REGISTRY.map((t) => t.name).sort());
    for (const tool of Object.keys(mcpTable.TOOL_CLASSES)) {
      for (const targetIsOwn of [true, false, undefined]) {
        for (const args of [{}, { reveal: true }, { vault: 'team:v1' }]) {
          expect([tool, toolCallClass(tool, args, { targetIsOwn })])
            .toEqual([tool, mcpTable.toolCallClass(tool, args, { targetIsOwn })]);
        }
      }
    }
  });
});
