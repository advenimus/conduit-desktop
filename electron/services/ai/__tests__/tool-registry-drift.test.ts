// @vitest-environment node
// CLAUDE.md/AGENTS.md list tools from TOOL_REGISTRY, while agents call the MCP server's own definitions.
// The two lists must name the same tools, each needing the same arguments.
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { TOOL_REGISTRY } from '../tool-registry.js';

const MCP_SRC = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..', '..', 'mcp', 'src');
const TOOLS_DIR = path.join(MCP_SRC, 'tools');
// Loaded by path: the electron build may not compile files from mcp/src.
const { buildToolRegistry } = (await import(path.join(MCP_SRC, 'tool-registry.ts'))) as {
  buildToolRegistry(): Map<string, { definition: { inputSchema?: unknown } }>;
};

function mcpToolNames(): string[] {
  const names = new Set<string>();
  for (const file of fs.readdirSync(TOOLS_DIR).filter((f) => f.endsWith('.ts'))) {
    const text = fs.readFileSync(path.join(TOOLS_DIR, file), 'utf-8');
    for (const m of text.matchAll(/^ {4}name: '([a-z_]+)',$/gm)) names.add(m[1]);
  }
  return [...names].sort();
}

describe('tool registry', () => {
  it('names every MCP tool and nothing else', () => {
    expect(TOOL_REGISTRY.map((t) => t.name).sort()).toEqual(mcpToolNames());
  });

  it('asks for the same required arguments as the MCP tool', () => {
    const mcp = buildToolRegistry();
    const required = (schema: unknown) => [...((schema as { required?: string[] } | undefined)?.required ?? [])].sort();
    const listed = TOOL_REGISTRY.map((t) => [t.name, required(t.parameters)]);
    const served = TOOL_REGISTRY.map((t) => [t.name, required(mcp.get(t.name)?.definition.inputSchema)]);
    expect(listed).toEqual(served);
    expect(served.filter(([, names]) => names.length > 0).length).toBeGreaterThan(20);
  });
});
