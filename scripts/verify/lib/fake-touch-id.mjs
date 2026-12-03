// The launcher's Touch ID switch: a device launched with CV_FAKE_TOUCH_ID=success|cancelled never asks
// the OS. The app's Touch ID helper (conduit-auth, electron/services/vault/biometric.ts) answers as the
// switch says, with the same output and exit status as the real helper, and building the helper (swiftc)
// writes an empty file. Every prompt is recorded. Other programs run as usual. Only the launcher, which
// the harness writes per device, loads this file.

import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';

export const TOUCH_ID_ANSWERS = ['success', 'cancelled'];
const HELPER = 'conduit-auth';

/** What the fake answers for one run: { stdout, failed } or null when the program is not faked. */
function fakeRun(file, args, state) {
  if (!Array.isArray(args)) return null;
  const name = path.basename(String(file));
  if (name === 'swiftc' && args.some((a) => String(a).endsWith(`${HELPER}.swift`))) {
    fs.writeFileSync(args[args.indexOf('-o') + 1], '');
    return { stdout: '', failed: false };
  }
  if (name !== HELPER) return null;
  if (args[0] === 'check') return { stdout: 'available\n', failed: false };
  state.prompts.push({ reason: args[1] ?? null });
  return { stdout: `${state.answer}\n`, failed: state.answer !== 'success' };
}

function failure(file, stdout) {
  return Object.assign(new Error(`Command failed: ${file}`), { code: 1, stdout, stderr: '' });
}

/**
 * Patches `childProcess.execFile` (callback and promisified forms). Returns the switch's state,
 * { answer, prompts }, whose answer the harness may change; null and no change when `answer` is empty.
 */
export function installFakeTouchId(childProcess, answer) {
  if (!answer) return null;
  if (!TOUCH_ID_ANSWERS.includes(answer)) throw new Error(`CV_FAKE_TOUCH_ID must be one of ${TOUCH_ID_ANSWERS.join(', ')}`);
  const state = { answer, prompts: [] };
  const original = childProcess.execFile;
  const custom = original[promisify.custom];
  const wrapped = function fakeTouchId(file, args, ...rest) {
    const run = fakeRun(file, args, state);
    if (run === null) return original.call(this, file, args, ...rest);
    const callback = rest.find((r) => typeof r === 'function');
    process.nextTick(() => callback?.(run.failed ? failure(file, run.stdout) : null, run.stdout, ''));
    return undefined;
  };
  wrapped[promisify.custom] = (file, args, ...rest) => {
    const run = fakeRun(file, args, state);
    if (run === null) return custom(file, args, ...rest);
    return run.failed ? Promise.reject(failure(file, run.stdout)) : Promise.resolve({ stdout: run.stdout, stderr: '' });
  };
  childProcess.execFile = wrapped;
  return state;
}
