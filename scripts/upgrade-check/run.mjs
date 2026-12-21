#!/usr/bin/env node
// Do secrets saved by one Electron version still open in another? Seals throwaway secrets with the
// app's own store code on the old version, opens them on the version this repo uses, then the other
// way round (a downgrade). Run after `tsc -p electron/tsconfig.json`:
//   node scripts/upgrade-check/run.mjs <old version>
// On macOS it always uses Chromium's stand-in key, never the Keychain, so it proves the file format
// only. On Linux it needs a display and an unlocked keyring (linux-session.sh gives a CI machine both).

import { execFileSync, spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.resolve(HERE, '..', '..');
const CODE = path.join(REPO, 'dist-electron');
const PROBE_TIMEOUT_MS = 90_000;
const EXACT_VERSION = /^\d+\.\d+\.\d+$/;

function electronIn(modulesDir) {
  const dir = path.join(modulesDir, 'electron');
  return path.join(dir, 'dist', fs.readFileSync(path.join(dir, 'path.txt'), 'utf8').trim());
}

function installElectron(version, into) {
  fs.mkdirSync(into, { recursive: true });
  fs.writeFileSync(path.join(into, 'package.json'), '{"private":true}');
  const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';
  const options = { cwd: into, stdio: 'inherit' };
  // Windows starts npm.cmd only through a shell.
  execFileSync(npm, ['install', '--ignore-scripts', '--no-audit', '--no-fund', `electron@${version}`], { ...options, shell: process.platform === 'win32' });
  execFileSync(process.execPath, [path.join(into, 'node_modules', 'electron', 'install.js')], options);
  return electronIn(path.join(into, 'node_modules'));
}

function switches() {
  if (process.platform === 'darwin') return ['--use-mock-keychain'];
  if (process.platform === 'linux') return ['--no-sandbox', '--disable-gpu'];
  return [];
}

function probe(electron, mode, dir) {
  const { ELECTRON_RUN_AS_NODE: _unused, ...env } = process.env;
  const res = spawnSync(electron, [...switches(), path.join(HERE, 'probe')], {
    encoding: 'utf8', timeout: PROBE_TIMEOUT_MS, killSignal: 'SIGKILL', env: { ...env, PROBE_MODE: mode, PROBE_DIR: dir, PROBE_CODE: CODE },
  });
  const line = (res.stdout ?? '').split(/\r?\n/).find((l) => l.startsWith('PROBE '));
  if (!line) throw new Error(`${mode}: no answer (status ${res.status}, signal ${res.signal})\n${(res.stderr ?? '').slice(-1500)}`);
  const result = JSON.parse(line.slice('PROBE '.length));
  console.log(JSON.stringify(result));
  if (result.error) throw new Error(`${mode}: ${result.error}`);
  return result;
}

/** Each secret file under `dir` and a hash of it. The browser's own profile changes on every start, so it is left out. */
function secretFiles(dir) {
  const out = {};
  for (const entry of fs.readdirSync(dir, { withFileTypes: true, recursive: true })) {
    const full = path.join(entry.parentPath, entry.name);
    const rel = path.relative(dir, full);
    if (entry.isFile() && !rel.startsWith('profile')) out[rel] = crypto.createHash('sha256').update(fs.readFileSync(full)).digest('hex');
  }
  return out;
}

function crossing(label, writer, reader, dir) {
  console.log(`\n== ${label}`);
  fs.mkdirSync(dir, { recursive: true });
  const failures = Object.entries(probe(writer, 'seal', dir).stores).filter(([, r]) => r !== true).map(([n, r]) => `${n} was not saved: ${r}`);
  const before = secretFiles(dir);
  if (Object.keys(before).length === 0) failures.push('no secret file was written');
  failures.push(...Object.entries(probe(reader, 'open', dir).stores).filter(([, r]) => r !== true).map(([n, r]) => `${n} did not open: ${r}`));
  const after = secretFiles(dir);
  failures.push(...Object.keys(before).filter((f) => before[f] !== after[f]).map((f) => `${f} was ${after[f] ? 'rewritten' : 'deleted'} by reading it`));
  console.log(failures.length === 0 ? `PASS: ${Object.keys(before).length} secret files opened and were left as they were` : `FAIL:\n  ${failures.join('\n  ')}`);
  return failures.length === 0;
}

function main() {
  const oldVersion = process.argv[2] ?? '';
  if (!EXACT_VERSION.test(oldVersion)) throw new Error('Usage: node scripts/upgrade-check/run.mjs <old Electron version, such as 44.13.3>');
  if (!fs.existsSync(CODE)) throw new Error('dist-electron is missing. Run `npx tsc -p electron/tsconfig.json` first.');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-upgrade-'));
  try {
    const oldElectron = installElectron(oldVersion, path.join(work, 'old'));
    const newElectron = electronIn(path.join(REPO, 'node_modules'));
    const upgrade = crossing('upgrade: saved by the old version, opened by the new', oldElectron, newElectron, path.join(work, 'up'));
    const downgrade = crossing('downgrade: saved by the new version, opened by the old', newElectron, oldElectron, path.join(work, 'down'));
    process.exitCode = upgrade && downgrade ? 0 : 1;
  } finally {
    fs.rmSync(work, { recursive: true, force: true, maxRetries: 5, retryDelay: 1_000 });
  }
}

main();
