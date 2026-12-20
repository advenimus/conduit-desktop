/**
 * Windows Hello as the biometric gate on Windows: the same job the Touch ID helper does on macOS.
 * Electron has no Windows Hello call, so Windows PowerShell (part of Windows) runs the WinRT
 * UserConsentVerifier for us. The rules for what its answer means live in windows-hello-rules.ts.
 */

import os from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { BrowserWindow } from 'electron';
import type { BiometricGate } from './biometric-gate.js';
import {
  VERIFICATION_OPERATION_IID,
  availabilityAnswer,
  helloWindowsBuild,
  powerShellCommand,
  verificationAnswer,
  windowHandleArg,
} from './windows-hello-rules.js';
import { HELLO_ENV, WINDOWS_HELLO_SCRIPT } from './windows-hello-script.js';

const execFileAsync = promisify(execFile);

const HELPER_TIMEOUT_MS = 60_000;
const LOG = '[windows-hello]';
export const NO_WINDOW_MESSAGE = 'Open the Conduit window to use Windows Hello.';
const OLD_WINDOWS_MESSAGE = 'Windows Hello needs Windows 11. Unlock with your master password.';
const HELPER_FAILED = "error:Windows Hello didn't work. Unlock with your master password.";

/** The window the prompt belongs to: the one in front, else any shown Conduit window. */
function conduitWindowHandle(): Buffer | null {
  const win = BrowserWindow.getFocusedWindow() ?? BrowserWindow.getAllWindows().find((w) => !w.isDestroyed() && w.isVisible()) ?? null;
  return win === null ? null : win.getNativeWindowHandle();
}

/** The helper prints only result names and exception types, never a secret; capped for the log. */
function lastLine(stdout: string): string {
  return (stdout.trim().split(/\r?\n/).pop() ?? '').slice(0, 120);
}

function errName(err: unknown): string {
  return err instanceof Error ? err.name : 'Error';
}

async function runHelper(vars: Readonly<Record<string, string>>): Promise<string> {
  const { file, args } = powerShellCommand(process.env.SystemRoot, WINDOWS_HELLO_SCRIPT);
  const { stdout } = await execFileAsync(file, args, { env: { ...process.env, ...vars }, timeout: HELPER_TIMEOUT_MS, windowsHide: true });
  return stdout;
}

export const windowsHelloGate: BiometricGate = {
  async available() {
    if (!helloWindowsBuild(os.release())) return false;
    try {
      const stdout = await runHelper({ [HELLO_ENV.mode]: 'check' });
      const ok = availabilityAnswer(stdout);
      if (!ok) console.info(`${LOG} Windows Hello is not available`, { answer: lastLine(stdout) });
      return ok;
    } catch (err) {
      console.warn(`${LOG} could not check whether Windows Hello is set up`, { name: errName(err) });
      return false;
    }
  },

  async prompt(reason) {
    if (!helloWindowsBuild(os.release())) return `error:${OLD_WINDOWS_MESSAGE}`;
    const window = windowHandleArg(conduitWindowHandle());
    if (window === null) return `error:${NO_WINDOW_MESSAGE}`;
    let stdout: string;
    try {
      stdout = await runHelper({
        [HELLO_ENV.mode]: 'auth',
        [HELLO_ENV.window]: window,
        [HELLO_ENV.message]: reason,
        [HELLO_ENV.iid]: VERIFICATION_OPERATION_IID,
      });
    } catch (err) {
      console.warn(`${LOG} the Windows Hello prompt could not run`, { name: errName(err) });
      return HELPER_FAILED;
    }
    const answer = verificationAnswer(stdout);
    if (answer.startsWith('error:')) console.warn(`${LOG} Windows Hello did not confirm the person`, { answer: lastLine(stdout) });
    return answer;
  },
};
