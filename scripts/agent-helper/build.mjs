#!/usr/bin/env node
// Builds the agent helper: Conduit's MCP server (mcp/src) bundled into one script and built into a Node
// single executable application on the pinned Node (plan.mjs), at mcp/helper/<platform>-<arch>/.
//
//   node scripts/agent-helper/build.mjs              this computer's platform and processor
//   node scripts/agent-helper/build.mjs --shipped    every platform Conduit ships for
//   node scripts/agent-helper/build.mjs --target linux-x64 [--target ...]
//
// Pinned Node downloads are checked against their SHA-256 and kept in CONDUIT_BUILD_CACHE (default
// ~/.cache/conduit-build). macOS helpers are signed ad hoc here with their own identifier, the
// hardened runtime and build/entitlements.agent-helper.plist; electron-builder re-signs them with the
// release identity (scripts/mac-sign.cjs). A macOS helper can only be built on macOS.

import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { fileURLToPath } from 'node:url';
import { bundleDefine, helperOutputPath, nodeBuild, NODE_VERSION, postjectArgs, seaConfig, SHIPPED_TARGETS } from './plan.mjs';

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const require = createRequire(import.meta.url);
const macSign = require('../mac-sign.cjs');

function cacheDir() {
  return path.join(process.env.CONDUIT_BUILD_CACHE || path.join(os.homedir(), '.cache', 'conduit-build'), 'node', `v${NODE_VERSION}`);
}

function sha256(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

async function download(url, file) {
  const res = await fetch(url);
  if (!res.ok || !res.body) throw new Error(`Download of ${url} failed: HTTP ${res.status}`);
  await pipeline(Readable.fromWeb(res.body), fs.createWriteStream(file));
}

/** The pinned `node` program for `target`, downloaded and checked once. */
async function pinnedNode(target) {
  const build = nodeBuild(target);
  const dir = path.join(cacheDir(), target);
  const program = path.join(dir, build.binary ?? 'node.exe');
  const marker = path.join(dir, '.verified');
  if (fs.existsSync(program) && fs.existsSync(marker) && fs.readFileSync(marker, 'utf-8') === build.sha256) return program;

  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(dir, { recursive: true });
  const downloaded = path.join(dir, build.fileName);
  console.log(`[agent-helper] downloading Node ${NODE_VERSION} for ${target}`);
  await download(build.url, downloaded);
  const actual = sha256(downloaded);
  if (actual !== build.sha256) {
    fs.rmSync(dir, { recursive: true, force: true });
    throw new Error(`Node ${NODE_VERSION} for ${target} has SHA-256 ${actual}, expected ${build.sha256}`);
  }
  if (build.binary) {
    execFileSync('tar', ['-xzf', downloaded, '-C', dir, build.binary]);
    fs.rmSync(downloaded);
  } else {
    fs.renameSync(downloaded, program);
  }
  fs.writeFileSync(marker, build.sha256);
  return program;
}

async function bundle(workDir) {
  const esbuild = await import('esbuild');
  const outfile = path.join(workDir, 'conduit-mcp.cjs');
  await esbuild.build({
    entryPoints: [path.join(REPO, 'mcp', 'src', 'index.ts')],
    absWorkingDir: path.join(REPO, 'mcp'),
    bundle: true,
    platform: 'node',
    format: 'cjs',
    target: 'node24',
    outfile,
    define: bundleDefine(REPO),
    logLevel: 'warning',
  });
  return outfile;
}

function stampOf(script, target) {
  const hash = crypto.createHash('sha256');
  hash.update(fs.readFileSync(script));
  hash.update(`${NODE_VERSION}\n${target}\n`);
  hash.update(fs.readFileSync(macSign.HELPER_ENTITLEMENTS));
  hash.update(fs.readFileSync(fileURLToPath(import.meta.url)));
  hash.update(fs.readFileSync(path.join(path.dirname(fileURLToPath(import.meta.url)), 'plan.mjs')));
  return hash.digest('hex');
}

function signForMac(program) {
  execFileSync('codesign', ['--remove-signature', program]);
  return () =>
    execFileSync('codesign', [
      '--sign', '-', '--force', '--options', 'runtime',
      '--entitlements', macSign.HELPER_ENTITLEMENTS,
      '--identifier', macSign.HELPER_IDENTIFIER,
      program,
    ]);
}

async function buildTarget(target, script, hostNode) {
  const [platform] = target.split('-');
  if (platform === 'darwin' && process.platform !== 'darwin') throw new Error('A macOS agent helper can only be built on macOS (it must be signed)');
  const out = helperOutputPath(REPO, target);
  const stampFile = `${out}.stamp`;
  const stamp = stampOf(script, target);
  if (fs.existsSync(out) && fs.existsSync(stampFile) && fs.readFileSync(stampFile, 'utf-8') === stamp) {
    console.log(`[agent-helper] ${target} is up to date`);
    return out;
  }

  const workDir = path.join(REPO, 'mcp', 'helper', '.work', target);
  fs.rmSync(workDir, { recursive: true, force: true });
  fs.mkdirSync(workDir, { recursive: true });
  const blob = path.join(workDir, 'conduit-mcp.blob');
  const config = path.join(workDir, 'sea-config.json');
  fs.writeFileSync(config, JSON.stringify(seaConfig({ main: script, output: blob }), null, 2));
  execFileSync(hostNode, ['--experimental-sea-config', config], { stdio: 'inherit' });

  const building = path.join(workDir, path.basename(out));
  fs.copyFileSync(await pinnedNode(target), building);
  fs.chmodSync(building, 0o755);
  const sign = platform === 'darwin' ? signForMac(building) : null;
  const { inject } = require('postject');
  const [file, resource, , , sentinelFuse, ...macho] = postjectArgs(building, blob, platform);
  await inject(file, resource, fs.readFileSync(blob), { sentinelFuse, machoSegmentName: macho[1], overwrite: true });
  if (sign) {
    sign();
    macSign.checkHelperSignature(building);
  }

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.renameSync(building, out);
  fs.writeFileSync(stampFile, stamp);
  fs.rmSync(workDir, { recursive: true, force: true });
  console.log(`[agent-helper] built ${path.relative(REPO, out)} on Node ${NODE_VERSION}`);
  return out;
}

function targetsFromArgs(argv) {
  if (argv.includes('--shipped')) return SHIPPED_TARGETS;
  const targets = argv.flatMap((arg, i) => (arg === '--target' ? [argv[i + 1]] : []));
  return targets.length > 0 ? targets : [`${process.platform}-${process.arch}`];
}

async function main() {
  const targets = targetsFromArgs(process.argv.slice(2));
  const hostNode = await pinnedNode(`${process.platform}-${process.arch}`);
  const scriptDir = path.join(REPO, 'mcp', 'helper', '.work');
  fs.mkdirSync(scriptDir, { recursive: true });
  const script = await bundle(scriptDir);
  for (const target of targets) await buildTarget(target, script, hostNode);
  fs.rmSync(script);
}

main().catch((err) => {
  console.error(`[agent-helper] ${err.message}`);
  process.exit(1);
});
