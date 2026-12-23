// @vitest-environment node
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { agentHelperPath, conduitMcpLaunch, stableHelperCopyPath } from '../conduit-mcp-launch.js';
import { refreshHelperCopy } from '../agent-helper-copy.js';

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

describe('the helper path written into configs that outlive this run', () => {
  const packaged = { packaged: true, resourcesPath: '/tmp/.mount_ConduiAbC123/resources', appPath: '/ignored', arch: 'x64', dataDir: '/home/sam/.config/conduit/conduit' };

  it('is a copy in the data folder on a Linux AppImage, whose mount moves every start', () => {
    const where = { ...packaged, platform: 'linux' as const, appImage: '/home/sam/Apps/Conduit.AppImage' };
    expect(stableHelperCopyPath(where)).toBe(path.join(packaged.dataDir, 'agent-helper', 'conduit-mcp'));
  });

  it('is not needed anywhere else, where configs name the helper itself', () => {
    for (const where of [
      { ...packaged, resourcesPath: '/opt/Conduit/resources', platform: 'linux' as const, appImage: undefined },
      { ...packaged, resourcesPath: '/Applications/Conduit.app/Contents/Resources', platform: 'darwin' as const, appImage: '/stray' },
      { ...packaged, resourcesPath: 'C:\\Conduit\\resources', platform: 'win32' as const, appImage: undefined },
      { ...packaged, packaged: false, appPath: '/src/conduit-desktop', platform: 'linux' as const, appImage: '/home/sam/Apps/Conduit.AppImage' },
    ]) {
      expect(stableHelperCopyPath(where)).toBeNull();
    }
  });
});

describe('the helper copy in the data folder', () => {
  function files(existing: Record<string, string>) {
    const store = new Map(Object.entries(existing));
    const copies: [string, string][] = [];
    return {
      store,
      copies,
      api: {
        exists: (f: string) => store.has(f),
        read: (f: string) => store.get(f) ?? null,
        copyExecutable: (from: string, to: string) => {
          copies.push([from, to]);
          store.set(to, 'helper');
        },
        write: (f: string, text: string) => void store.set(f, text),
      },
    };
  }

  it('is made when missing and stamped with the app version', () => {
    const f = files({});
    expect(refreshHelperCopy('/mnt/helper', '/data/agent-helper/conduit-mcp', '0.19.0', f.api)).toBe(true);
    expect(f.copies).toEqual([['/mnt/helper', '/data/agent-helper/conduit-mcp']]);
    expect(f.store.get('/data/agent-helper/conduit-mcp.version')).toBe('0.19.0\n');
  });

  it('is kept while the app version is the same, and replaced when it changes', () => {
    const f = files({ '/data/agent-helper/conduit-mcp': 'helper', '/data/agent-helper/conduit-mcp.version': '0.19.0\n' });
    expect(refreshHelperCopy('/mnt/helper', '/data/agent-helper/conduit-mcp', '0.19.0', f.api)).toBe(false);
    expect(refreshHelperCopy('/mnt/helper', '/data/agent-helper/conduit-mcp', '0.19.1', f.api)).toBe(true);
    expect(f.store.get('/data/agent-helper/conduit-mcp.version')).toBe('0.19.1\n');
  });
});
