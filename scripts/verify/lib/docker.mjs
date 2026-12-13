// Docker for the local Appwrite stack runs on OrbStack, never Docker Desktop: every call names the
// `orbstack` context when this machine has it. A machine without it (a Linux box) uses its default.

import { runCommand } from './proc.mjs';

const ORBSTACK_CONTEXT = 'orbstack';

let contextArgs = null;

/** `['--context', 'orbstack']` when that context exists, else `[]`. */
export async function dockerContextArgs() {
  if (contextArgs) return contextArgs;
  const listed = await runCommand('docker', ['context', 'ls', '--format', '{{.Name}}'], { allowFailure: true, timeoutMs: 30_000, label: 'docker context ls' })
    .catch(() => ({ stdout: '' }));
  contextArgs = listed.stdout.split('\n').map((n) => n.trim()).includes(ORBSTACK_CONTEXT) ? ['--context', ORBSTACK_CONTEXT] : [];
  return contextArgs;
}

/** `docker <context> <args>` through runCommand. */
export async function docker(args, opts = {}) {
  return runCommand('docker', [...(await dockerContextArgs()), ...args], opts);
}
