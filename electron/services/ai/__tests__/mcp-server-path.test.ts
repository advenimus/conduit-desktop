import { describe, expect, it } from 'vitest';
import { McpServerPath } from '../mcp-server-path.js';

describe('McpServerPath', () => {
  it('has no path until one is set', () => {
    expect(new McpServerPath().get()).toBeNull();
  });

  it('hands out the path it was given', () => {
    const server = new McpServerPath();
    server.set('/app/helper');
    expect(server.get()).toBe('/app/helper');
  });

  it('hands out nothing while the gate says MCP access is not allowed', () => {
    const server = new McpServerPath();
    let allowed = true;
    server.set('/app/helper');
    server.setGate(() => allowed);
    expect(server.get()).toBe('/app/helper');
    allowed = false;
    expect(server.get()).toBeNull();
  });
});
