// What the agent helper is built from and where it goes. The helper is Conduit's MCP server (mcp/) as
// a Node single executable application on one pinned Node release, so programs start it directly and
// the Conduit program never runs as Node.

import fs from 'node:fs';
import path from 'node:path';

export const NODE_VERSION = '24.22.3';

/** The processor each platform ships for (electron-builder.yml). */
export const SHIPPED_TARGETS = ['darwin-arm64', 'win32-x64', 'linux-x64'];

const SEA_FUSE = 'NODE_SEA_FUSE_fce680ab2cc467b6e072b8b5df1996b2';
const DIST = `https://nodejs.org/dist/v${NODE_VERSION}`;

// From the release's SHASUMS256.txt.
const NODE_BUILDS = {
  'darwin-arm64': { archive: `node-v${NODE_VERSION}-darwin-arm64.tar.gz`, sha256: 'ff6e17d4874b76d272212b908cc020d6e815fba5a6c7eaaa06add725840307fd' },
  'darwin-x64': { archive: `node-v${NODE_VERSION}-darwin-x64.tar.gz`, sha256: '977614af0504c81045e7fd85596dbca0e5f951b96681516dadafedcca8c447f7' },
  'linux-x64': { archive: `node-v${NODE_VERSION}-linux-x64.tar.gz`, sha256: '061ec3e3062115705b56b51fa9cc330ab50d34b6969387d4e4b1a50c6809acc2' },
  'linux-arm64': { archive: `node-v${NODE_VERSION}-linux-arm64.tar.gz`, sha256: '261af2af250dfd7e9f25cf151d1b2713a0adf8f10a9ad116c4947f68627affe8' },
  'win32-x64': { exe: 'win-x64/node.exe', sha256: '86fc4785327db5f5c7558dc6156c543b433c313e813a222e088086222ab4afa6' },
  'win32-arm64': { exe: 'win-arm64/node.exe', sha256: '172e320db179ce416fc012b96b9917dacfb442beb081de57c4deaed7b5a24644' },
};

/**
 * The pinned Node download for `target` (`<platform>-<arch>`): its URL, the path of the `node` program
 * inside the archive (null when the download is the program itself) and its SHA-256.
 */
export function nodeBuild(target) {
  const build = NODE_BUILDS[target];
  if (!build) throw new Error(`No pinned Node build for ${target}; known: ${Object.keys(NODE_BUILDS).join(', ')}`);
  if (build.exe) return { url: `${DIST}/${build.exe}`, fileName: `node-v${NODE_VERSION}-${target}.exe`, binary: null, sha256: build.sha256 };
  const folder = build.archive.replace(/\.tar\.gz$/, '');
  return { url: `${DIST}/${build.archive}`, fileName: build.archive, binary: `${folder}/bin/node`, sha256: build.sha256 };
}

export function helperFileName(platform) {
  return platform === 'win32' ? 'conduit-mcp.exe' : 'conduit-mcp';
}

/** Mirrors agentHelperPath() in electron/services/ai/conduit-mcp-launch.ts for a dev build. */
export function helperOutputPath(repoRoot, target) {
  const platform = target.split('-')[0];
  return path.join(repoRoot, 'mcp', 'helper', target, helperFileName(platform));
}

// No Node options reach the helper from NODE_OPTIONS or its command line, so it runs nothing but
// Conduit's MCP server.
export function seaConfig({ main, output }) {
  return {
    main,
    output,
    disableExperimentalSEAWarning: true,
    useSnapshot: false,
    useCodeCache: false,
    execArgv: [],
    execArgvExtension: 'none',
  };
}

export function postjectArgs(binary, blob, platform) {
  const args = [binary, 'NODE_SEA_BLOB', blob, '--sentinel-fuse', SEA_FUSE];
  return platform === 'darwin' ? [...args, '--macho-segment-name', 'NODE_SEA'] : args;
}

/** Build-time values for the helper's bundle: it reports the version of the app it ships in. */
export function bundleDefine(repoRoot) {
  const { version } = JSON.parse(fs.readFileSync(path.join(repoRoot, 'package.json'), 'utf-8'));
  if (typeof version !== 'string' || version === '') throw new Error('The root package.json has no version');
  return { __CONDUIT_APP_VERSION__: JSON.stringify(version) };
}
