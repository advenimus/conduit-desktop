// The install check for the user's own Claude Code and Codex: where the program is, its version
// against the tested one, how it is signed in, and the help and chat-start rule that follow. Every
// program run gets the hand-built environment, so the answer is what a chat would see.

import { execFile } from 'node:child_process';
import { findProgram, type FindProgramOptions } from './find-program.js';
import { buildProviderEnv } from './provider-env.js';
import { programCommand } from './program-command.js';
import { chatStart, ownKeyHelp, providerHelp, PROVIDER_NAMES, type ChatStart, type InstallJudgement } from './provider-help.js';
import { OLDEST_VERSIONS, TESTED_VERSIONS, judgeVersion, readVersion, type ProviderProgram } from './provider-versions.js';
import { claudeSignInFromAuthStatus, codexSignInFromAccount, signInLabel, type SignIn } from './sign-in.js';
import { readCodexAccount } from './codex-account-probe.js';
import { stopProgram } from './stop-program.js';

const RUN_TIMEOUT_MS = 10_000;

export interface ProviderStatus {
  program: ProviderProgram;
  /** The provider's name on screen: "Claude" or "Codex". */
  name: string;
  path: string | null;
  version: string | null;
  testedVersion: string;
  /** The oldest version a chat starts on. */
  oldestVersion: string;
  judgement: InstallJudgement;
  signIn: SignIn;
  signInLabel: string;
  /** Install, update or sign-in help, or null when nothing is needed. */
  help: string | null;
  /** How to switch to the user's own API key inside the program, or null. */
  ownKeyHelp: string | null;
  chatStart: ChatStart;
}

export interface ProviderCheckOptions extends FindProgramOptions {
  /** Also ask the program how it is signed in (default true). */
  signIn?: boolean;
}

/** stdout of a run, whatever its exit code (a signed-out `auth status` may exit non-zero), or null. */
function run(executable: string, args: string[], env: Record<string, string>): Promise<string | null> {
  return new Promise((resolve) => {
    const command = programCommand(executable, args);
    const child = execFile(
      command.file,
      command.args,
      { env, shell: command.shell, windowsHide: true },
      (err, stdout) => {
        clearTimeout(timer);
        resolve(typeof stdout === 'string' && stdout.trim() !== '' ? stdout : err ? null : '');
      },
    );
    const timer = setTimeout(() => stopProgram(child), RUN_TIMEOUT_MS);
  });
}

async function readSignIn(program: ProviderProgram, executable: string, env: Record<string, string>): Promise<SignIn> {
  if (program === 'claude') return claudeSignInFromAuthStatus(await run(executable, ['auth', 'status', '--json'], env));
  return codexSignInFromAccount(await readCodexAccount(executable, env, RUN_TIMEOUT_MS));
}

/** Finds the program and reads its version only: what a chat start needs, without a sign-in check. */
export async function findInstall(program: ProviderProgram, options: ProviderCheckOptions = {}) {
  const env = buildProviderEnv(options.env ?? process.env, options.platform);
  const path = findProgram(program, options);
  const version = path === null ? null : readVersion((await run(path, ['--version'], env)) ?? '');
  const judgement: InstallJudgement = path === null ? 'missing' : judgeVersion(program, version);
  return { path, version, judgement, env, chatStart: chatStart(program, judgement, version) };
}

export async function checkProvider(program: ProviderProgram, options: ProviderCheckOptions = {}): Promise<ProviderStatus> {
  const install = await findInstall(program, options);
  const usable = install.path !== null && install.judgement !== 'too-old';
  let signIn: SignIn = { state: 'unknown' };
  if (usable) signIn = options.signIn === false ? { state: 'not-checked' } : await readSignIn(program, install.path!, install.env);
  return {
    program,
    name: PROVIDER_NAMES[program],
    path: install.path,
    version: install.version,
    testedVersion: TESTED_VERSIONS[program],
    oldestVersion: OLDEST_VERSIONS[program],
    judgement: install.judgement,
    signIn,
    signInLabel: signInLabel(program, signIn),
    help: providerHelp(program, install.judgement, signIn),
    ownKeyHelp: ownKeyHelp(program, install.judgement, signIn),
    chatStart: install.chatStart,
  };
}
