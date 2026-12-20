// The launcher's real-provider switch, for the opt-in real-providers suite only: a device launched with
// CV_REAL_PROVIDER_HOME=<home> starts the installed Claude Code and Codex with that HOME, so they find
// the owner's own sign-in (the macOS keychain and ~/.codex live under the real home), while the device
// itself and every other program keep the device's own home. Only the launcher loads this file.

import { promisify } from 'node:util';
import { providerOf } from './provider-redirect.mjs';

const WRAPPED = ['spawn', 'spawnSync', 'execFile', 'execFileSync'];

const isOptions = (v) => v !== null && typeof v === 'object' && !Array.isArray(v);

/** The call's arguments after the command, with its options' env set to HOME=home. */
function withHome(rest, home) {
  const [first, ...after] = rest;
  const args = Array.isArray(first) ? first : [];
  const tail = Array.isArray(first) ? after : rest.filter((v, i) => i > 0 || v !== undefined);
  const [maybeOptions, ...others] = tail;
  if (isOptions(maybeOptions)) return [args, { ...maybeOptions, env: { ...(maybeOptions.env ?? process.env), HOME: home } }, ...others];
  return [args, { env: { ...process.env, HOME: home } }, ...tail];
}

/**
 * Patches `childProcess` (the node:child_process module object) so `claude` and `codex` start with
 * HOME=home. Every such start is pushed to `record` as { program, command, args, realHome: true }.
 * Returns false and changes nothing when `home` is empty.
 */
export function installRealProviderHome(childProcess, home, record = []) {
  if (!home) return false;
  const adjust = (command, rest) => {
    const program = providerOf(command);
    if (program === null) return rest;
    const next = withHome(rest, home);
    record.push({ program, command, args: [...next[0]], realHome: true });
    return next;
  };
  for (const name of WRAPPED) {
    const original = childProcess[name];
    const wrapped = function startWithRealHome(command, ...rest) {
      return original.call(this, command, ...adjust(command, rest));
    };
    const custom = original[promisify.custom];
    if (custom) wrapped[promisify.custom] = (command, ...rest) => custom(command, ...adjust(command, rest));
    childProcess[name] = wrapped;
  }
  return true;
}
