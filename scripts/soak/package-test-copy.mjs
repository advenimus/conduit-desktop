// Packages a test-only copy of Conduit for soak runs: the real app code in a real packaged, signed
// macOS bundle, but named ConduitSoak (com.conduit.soak), with no conduit:// or .conduit handler, no
// update feed, its own Local Network identity, and pointed at the local Appwrite stack with the dev
// data folder instead of production. Run `npm run build` first.
//
//   node scripts/soak/package-test-copy.mjs --out <folder> [--adhoc]
//
// Signs with the Developer ID Application identity in the login keychain when codesign can use it with
// no prompt (checked on a scratch file first), else ad-hoc. Hardened runtime, the release
// entitlements, no secure timestamp (that would contact Apple), never notarized.

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const PRODUCT = 'ConduitSoak';
const { SOAK_BUNDLE_ID } = require('./after-pack.cjs');
const ENV_MODULE = path.join(REPO, 'dist-electron', 'services', 'vault-session', 'effective-limit.js');
const PACKAGED_IS_PRODUCTION = "if (isPackaged)\n        return 'production';";
const PACKAGED_IS_PREVIEW = "if (isPackaged)\n        return 'preview';";
const STAGE = path.join(REPO, 'dist-electron', 'soak');
const SIGN_CHECK_TIMEOUT_MS = 20_000;

function args() {
  const argv = process.argv.slice(2);
  const out = argv.includes('--out') ? argv[argv.indexOf('--out') + 1] : null;
  if (!out) throw new Error('usage: node scripts/soak/package-test-copy.mjs --out <folder> [--adhoc]');
  return { out: path.resolve(out), adhoc: argv.includes('--adhoc') };
}

function run(cmd, list, opts = {}) {
  const res = spawnSync(cmd, list, { encoding: 'utf8', ...opts });
  if (res.status !== 0) throw new Error(`${cmd} ${list.join(' ')} failed (${res.status ?? res.signal}): ${(res.stderr || res.stdout || '').trim().slice(-2000)}`);
  return res.stdout;
}

function requireBuilt() {
  for (const rel of ['dist-electron/main.js', 'dist/index.html', 'mcp/dist/index.js', 'mcp/helper/darwin-arm64/conduit-mcp']) {
    if (!fs.existsSync(path.join(REPO, rel))) throw new Error(`${rel} is missing: run npm run build first`);
  }
}

/** The Developer ID identity's hash when codesign signs a scratch file with it, quickly and with no prompt. */
function developerIdIdentity() {
  const listed = run('security', ['find-identity', '-v', '-p', 'codesigning']);
  const match = /\b([0-9A-F]{40}) "Developer ID Application: [^"]+"/.exec(listed);
  if (!match) return { identity: null, why: 'no Developer ID Application identity in the keychain' };
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soak-sign-check-'));
  try {
    const file = path.join(dir, 'true');
    fs.copyFileSync('/usr/bin/true', file);
    // A keychain prompt would block codesign; the timeout ends it, which also takes the prompt away.
    const res = spawnSync('codesign', ['-f', '-s', match[1], '--timestamp=none', file], { encoding: 'utf8', timeout: SIGN_CHECK_TIMEOUT_MS });
    if (res.error || res.status !== 0) return { identity: null, why: `codesign could not use it without a prompt (${res.error?.code ?? (res.stderr || '').trim()})` };
    return { identity: match[1], why: 'Developer ID Application, usable by codesign with no prompt' };
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
}

/** The copy's own entry and the one-line environment switch, in dist-electron only for the packaging. */
function stage() {
  const original = fs.readFileSync(ENV_MODULE, 'utf8');
  if (original.split(PACKAGED_IS_PRODUCTION).length !== 2) throw new Error(`${ENV_MODULE} no longer has the packaged-is-production line this copy switches`);
  fs.mkdirSync(STAGE, { recursive: true });
  fs.copyFileSync(path.join(HERE, 'entry.mjs'), path.join(STAGE, 'entry.mjs'));
  fs.copyFileSync(path.join(REPO, 'scripts', 'verify', 'lib', 'provider-redirect.mjs'), path.join(STAGE, 'provider-redirect.mjs'));
  fs.writeFileSync(ENV_MODULE, original.replace(PACKAGED_IS_PRODUCTION, PACKAGED_IS_PREVIEW));
  return () => {
    fs.writeFileSync(ENV_MODULE, original);
    fs.rmSync(STAGE, { recursive: true, force: true });
  };
}

function builderConfig(out, identity) {
  const yaml = require('js-yaml');
  const base = yaml.load(fs.readFileSync(path.join(REPO, 'electron-builder.yml'), 'utf8'));
  return {
    ...base,
    appId: SOAK_BUNDLE_ID,
    productName: PRODUCT,
    extraMetadata: { main: 'dist-electron/soak/entry.mjs', productName: PRODUCT },
    directories: { ...base.directories, output: out },
    electronDist: path.join(REPO, 'node_modules', 'electron', 'dist'),
    protocols: [],
    fileAssociations: [],
    publish: null,
    npmRebuild: false,
    afterPack: path.join(HERE, 'after-pack.cjs'),
    mac: { ...base.mac, identity, notarize: false, timestamp: 'none' },
  };
}

function verify(appPath) {
  const plist = path.join(appPath, 'Contents', 'Info.plist');
  const info = JSON.parse(run('plutil', ['-convert', 'json', '-o', '-', plist]));
  if (info.CFBundleIdentifier !== SOAK_BUNDLE_ID) throw new Error(`bundle id is ${info.CFBundleIdentifier}`);
  if (info.CFBundleURLTypes || info.CFBundleDocumentTypes) throw new Error('the copy still declares a URL scheme or document type');
  if (fs.existsSync(path.join(appPath, 'Contents', 'Resources', 'app-update.yml'))) throw new Error('the copy has an update feed');
  run('codesign', ['--verify', '--deep', '--strict', appPath]);
  const described = spawnSync('codesign', ['-dvv', appPath], { encoding: 'utf8' }).stderr;
  const fuses = run(path.join(REPO, 'node_modules', '.bin', 'electron-fuses'), ['read', '--app', appPath]);
  return {
    bundleId: info.CFBundleIdentifier,
    authority: /Authority=(.*)/.exec(described)?.[1] ?? 'none (ad-hoc)',
    teamId: /TeamIdentifier=(.*)/.exec(described)?.[1] ?? null,
    flags: /flags=(\S+)/.exec(described)?.[1] ?? null,
    fuses: fuses.split('\n').filter((l) => /is (Enabled|Disabled)/.test(l)).map((l) => l.trim()),
  };
}

function main() {
  const { out, adhoc } = args();
  requireBuilt();
  const chosen = adhoc ? { identity: null, why: 'ad-hoc asked for' } : developerIdIdentity();
  const identity = chosen.identity ?? '-';
  console.log(`[soak] signing: ${chosen.identity ? chosen.why : `ad-hoc (${chosen.why})`}`);
  fs.rmSync(out, { recursive: true, force: true });
  fs.mkdirSync(out, { recursive: true });
  const configFile = path.join(out, 'builder-config.json');
  fs.writeFileSync(configFile, JSON.stringify(builderConfig(out, identity), null, 2));
  const restore = stage();
  try {
    run(path.join(REPO, 'node_modules', '.bin', 'electron-builder'), ['--mac', '--dir', '--arm64', '--config', configFile], {
      cwd: REPO,
      env: { ...process.env, CSC_IDENTITY_AUTO_DISCOVERY: 'false' },
      stdio: ['ignore', 'inherit', 'inherit'],
    });
  } finally {
    restore();
  }
  const appPath = path.join(out, 'mac-arm64', `${PRODUCT}.app`);
  const checked = verify(appPath);
  fs.writeFileSync(path.join(out, 'test-copy.json'), `${JSON.stringify({ appPath, signing: chosen.why, ...checked }, null, 2)}\n`);
  console.log(JSON.stringify({ appPath, ...checked }, null, 2));
}

main();
