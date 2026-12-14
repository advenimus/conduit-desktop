// @vitest-environment node
// The agent helper is Conduit's MCP server built as a program of its own on a pinned Node, so the
// Conduit program never has to run as Node. These pin where it is built, what it runs on and where
// the packaged app and the dev app look for it.
import fs from 'node:fs';
import path from 'node:path';
import { parse } from 'yaml';
import { describe, expect, it } from 'vitest';
import { bundleDefine, helperOutputPath, nodeBuild, NODE_VERSION, postjectArgs, seaConfig, SHIPPED_TARGETS } from '../agent-helper/plan.mjs';
import { agentHelperPath } from '../../electron/services/ai/conduit-mcp-launch';

const here = path.dirname(new URL(import.meta.url).pathname);
const root = path.join(here, '..', '..');

interface ExtraResource { from: string; to: string }
const builder = parse(fs.readFileSync(path.join(root, 'electron-builder.yml'), 'utf8')) as Record<string, { extraResources?: ExtraResource[] }> & {
  extraResources: ExtraResource[];
};

const BUILDER_PLATFORM = { darwin: 'mac', win32: 'win', linux: 'linux' } as const;

describe('the agent helper build', () => {
  it('ships for the processor each platform ships for', () => {
    expect(SHIPPED_TARGETS).toEqual(['darwin-arm64', 'win32-x64', 'linux-x64']);
  });

  it('runs on one pinned Node release, checked against its published checksum', () => {
    expect(NODE_VERSION).toBe('24.22.3');
    expect(nodeBuild('darwin-arm64')).toMatchObject({
      url: 'https://nodejs.org/dist/v24.22.3/node-v24.22.3-darwin-arm64.tar.gz',
      binary: 'node-v24.22.3-darwin-arm64/bin/node',
      sha256: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd',
    });
    expect(nodeBuild('linux-x64')).toMatchObject({
      url: 'https://nodejs.org/dist/v24.22.3/node-v24.22.3-linux-x64.tar.gz',
      binary: 'node-v24.22.3-linux-x64/bin/node',
      sha256: '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2',
    });
    expect(nodeBuild('win32-x64')).toMatchObject({
      url: 'https://nodejs.org/dist/v24.22.3/win-x64/node.exe',
      binary: null,
      sha256: '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6',
    });
    expect(() => nodeBuild('sunos-sparc')).toThrow(/sunos-sparc/);
  });

  it('runs only its own script: no Node options from the environment or the command line', () => {
    expect(seaConfig({ main: '/b/conduit-mcp.cjs', output: '/b/conduit-mcp.blob' })).toEqual({
      main: '/b/conduit-mcp.cjs',
      output: '/b/conduit-mcp.blob',
      disableExperimentalSEAWarning: true,
      useSnapshot: false,
      useCodeCache: false,
      execArgv: [],
      execArgvExtension: 'none',
    });
  });

  it('puts the script in the segment macOS needs, and only there', () => {
    const fuse = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
    expect(postjectArgs('/b/conduit-mcp', '/b/blob', 'darwin')).toEqual(['/b/conduit-mcp', 'NODE_SEA_BLOB', '/b/blob', '--sentinel-fuse', fuse, '--macho-segment-name', 'NODE_SEA']);
    expect(postjectArgs('/b/conduit-mcp.exe', '/b/blob', 'win32')).toEqual(['/b/conduit-mcp.exe', 'NODE_SEA_BLOB', '/b/blob', '--sentinel-fuse', fuse]);
  });

  it('builds the helper where the dev app looks for it', () => {
    for (const target of SHIPPED_TARGETS) {
      const [platform, arch] = target.split('-') as [NodeJS.Platform, string];
      expect(helperOutputPath(root, target)).toBe(agentHelperPath({ packaged: false, resourcesPath: '/unused', appPath: root, platform, arch }));
    }
  });

  it("packs each platform's helper where the packaged app looks for it", () => {
    for (const target of SHIPPED_TARGETS) {
      const [platform, arch] = target.split('-') as [keyof typeof BUILDER_PLATFORM, string];
      const resources = builder[BUILDER_PLATFORM[platform]].extraResources ?? [];
      expect(resources, target).toContainEqual({ from: `mcp/helper/${target}/`, to: 'agent-helper/', filter: [path.basename(helperOutputPath(root, target))] });
      const packaged = agentHelperPath({ packaged: true, resourcesPath: '/R', appPath: '/unused', platform, arch });
      expect(packaged).toBe(path.join('/R', 'agent-helper', path.basename(helperOutputPath(root, target))));
    }
  });

  it("reports the version of the app it ships in, from the root package.json and nowhere else", () => {
    const { version } = JSON.parse(fs.readFileSync(path.join(root, 'package.json'), 'utf8')) as { version: string };
    expect(bundleDefine(root)).toEqual({ __CONDUIT_APP_VERSION__: JSON.stringify(version) });
    const index = fs.readFileSync(path.join(root, 'mcp', 'src', 'index.ts'), 'utf8');
    expect(index).toMatch(/import \{ SERVER_VERSION as VERSION \} from '\.\/version\.js'/);
    expect(index).not.toMatch(/VERSION\s*=\s*['"]/);
  });
});
