// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentHelperPath, conduitMcpLaunch } from '../conduit-mcp-launch.js';

describe("how programs start Conduit's MCP server", () => {
  it('runs the agent helper program itself, with no arguments and nothing set in its environment', () => {
    const helper = '/Applications/Conduit.app/Contents/Resources/agent-helper/conduit-mcp';
    expect(conduitMcpLaunch(helper)).toEqual({ command: helper, args: [], env: {} });
  });

  it("never starts the Conduit program itself", () => {
    const launch = conduitMcpLaunch('/opt/Conduit/resources/agent-helper/conduit-mcp');
    expect(launch.command).not.toBe(process.execPath);
    expect(Object.keys(launch.env)).not.toContain('ELECTRON_RUN_AS_NODE');
  });
});

describe('where the agent helper is', () => {
  it("is in the app's resources in a packaged build, named for the platform", () => {
    const base = { packaged: true, resourcesPath: '/Applications/Conduit.app/Contents/Resources', appPath: '/ignored', arch: 'arm64' };
    expect(agentHelperPath({ ...base, platform: 'darwin' })).toBe(path.join(base.resourcesPath, 'agent-helper', 'conduit-mcp'));
    expect(agentHelperPath({ ...base, platform: 'linux' })).toBe(path.join(base.resourcesPath, 'agent-helper', 'conduit-mcp'));
    expect(agentHelperPath({ ...base, platform: 'win32' })).toBe(path.join(base.resourcesPath, 'agent-helper', 'conduit-mcp.exe'));
  });

  it('is the one built for this platform and processor in a dev build', () => {
    const base = { packaged: false, resourcesPath: '/ignored', appPath: '/src/conduit-desktop' };
    expect(agentHelperPath({ ...base, platform: 'darwin', arch: 'arm64' })).toBe(path.join(base.appPath, 'mcp', 'helper', 'darwin-arm64', 'conduit-mcp'));
    expect(agentHelperPath({ ...base, platform: 'win32', arch: 'x64' })).toBe(path.join(base.appPath, 'mcp', 'helper', 'win32-x64', 'conduit-mcp.exe'));
  });
});
