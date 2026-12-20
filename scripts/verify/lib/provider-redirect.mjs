// The launcher's provider switch: a device launched with CV_PROVIDER_STAND_INS=<bin folder> runs the
// stand-in `claude` and `codex` from that folder whenever the app starts either program, by any path
// (the user's install, a PATH lookup, the Agent SDK's pathToClaudeCodeExecutable). Others are untouched.
// Only the launcher, which the harness writes per device, loads this file.

import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

export const PROVIDER_PROGRAMS = ['claude', 'codex'];
const WRAPPED = ['spawn', 'spawnSync', 'execFile', 'execFileSync'];

/** The provider a command starts ('claude' for /opt/homebrew/bin/claude, claude.exe and so on), or null. */
export function providerOf(command) {
  if (typeof command !== 'string') return null;
  const base = path.basename(command).replace(/\.(exe|cmd|bat)$/i, '').toLowerCase();
  return PROVIDER_PROGRAMS.includes(base) ? base : null;
}

/**
 * Patches `childProcess` (the node:child_process module object) so provider programs start from
 * `binDir`. Every redirected start is pushed to `record` as { program, command, args }. `pty`, the
 * node-pty module, gets the same switch on `spawn`, so a terminal chat runs the stand-in even when the
 * app found the program by its full path; those starts are recorded with `terminal: true`. Returns
 * false and changes nothing when `binDir` is empty.
 */
export function installProviderRedirect(childProcess, binDir, record = [], pty = null) {
  if (!binDir) return false;
  const target = (command, args, extra = {}) => {
    const program = providerOf(command);
    if (program === null) return command;
    const standIn = path.join(binDir, program);
    if (!fs.existsSync(standIn)) throw new Error(`This test device has no ${program} stand-in (CV_PROVIDER_STAND_INS=${binDir})`);
    record.push({ program, command, args: Array.isArray(args) ? [...args] : [], ...extra });
    return standIn;
  };
  if (pty) {
    const original = pty.spawn;
    pty.spawn = function redirectProvider(file, args, ...rest) {
      return original.call(this, target(file, args, { terminal: true }), args, ...rest);
    };
  }
  for (const name of WRAPPED) {
    const original = childProcess[name];
    const wrapped = function redirectProvider(command, args, ...rest) {
      return original.call(this, target(command, args), args, ...rest);
    };
    const custom = original[promisify.custom];
    if (custom) wrapped[promisify.custom] = (command, args, ...rest) => custom(target(command, args), args, ...rest);
    childProcess[name] = wrapped;
  }
  return true;
}
