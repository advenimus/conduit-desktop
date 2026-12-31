// Each test device gets a pasteboard of its own, so a suite that presses Copy (or an agent that pastes)
// never touches the clipboard of whoever is using the Mac. Also copied into the launcher app, which
// calls installPrivateClipboard. Off macOS a device uses the system's clipboard.

import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

/** The library's source, and the file it is built into once for each run. */
const SOURCE = 'private-pasteboard.m';
const LIBRARY = 'private-pasteboard.dylib';

const releasing = new Set();

function library(dir) {
  const file = path.join(dir, LIBRARY);
  if (fs.existsSync(file)) return file;
  const source = path.join(path.dirname(fileURLToPath(import.meta.url)), SOURCE);
  execFileSync('clang', ['-dynamiclib', '-fobjc-arc', '-arch', 'arm64', '-arch', 'x86_64', '-framework', 'AppKit', '-o', file, source], { stdio: ['ignore', 'ignore', 'pipe'] });
  return file;
}

/** macOS keeps a named pasteboard, and the test secrets on it, until it is let go. */
function release(name) {
  execFileSync('osascript', ['-l', 'JavaScript', '-e', `ObjC.import("AppKit"); $.NSPasteboard.pasteboardWithName(${JSON.stringify(name)}).releaseGlobally`], { stdio: 'ignore' });
}

/** What to add to the environment of `device`'s app. */
export function privateClipboardEnv(run, device, platform = process.platform) {
  if (platform !== 'darwin') return {};
  const name = `cv-${run.shortId}-${device}`;
  const env = { DYLD_INSERT_LIBRARIES: library(run.tmpRoot), CV_PASTEBOARD: name };
  if (!releasing.has(name)) {
    releasing.add(name);
    run.onCleanup(`release the clipboard of ${device}`, () => release(name));
  }
  return env;
}

/** The app reads copied files with osascript, which would see the real pasteboard: it then falls back to its own read. */
const readsThePasteboard = (command) => typeof command === 'string' && command.startsWith('osascript') && command.includes('NSPasteboard');

/** Inside the test app: what it starts loads no library, and nothing it runs looks at the real clipboard. */
export function installPrivateClipboard(cp, env = process.env) {
  if (!env.CV_PASTEBOARD) return;
  delete env.DYLD_INSERT_LIBRARIES;
  const execSync = cp.execSync;
  cp.execSync = (command, options) => (readsThePasteboard(command) ? '' : execSync(command, options));
}
