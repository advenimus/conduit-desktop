// Asks the user's Codex how it is signed in: a short `codex app-server` that answers `account/read`.
// `codex login status` is not used: it says "Logged in" for a login that no longer works.

import { spawn } from 'node:child_process';
import os from 'node:os';
import readline from 'node:readline';
import { CODEX_CLIENT_INFO } from '../codex/codex-app-server.js';
import { programCommand } from './program-command.js';
import { stopProgram } from './stop-program.js';
const ACCOUNT_READ_ID = 2;

/** The `account/read` result, or null when Codex did not answer in time or answered with an error. */
export function readCodexAccount(executable: string, env: Record<string, string>, timeoutMs: number): Promise<unknown> {
  return new Promise((resolve) => {
    const command = programCommand(executable, ['app-server']);
    const child = spawn(command.file, command.args, { env, cwd: os.tmpdir(), stdio: ['pipe', 'pipe', 'ignore'], shell: command.shell, windowsHide: true });
    let settled = false;
    const finish = (value: unknown) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      lines.close();
      child.stdin.end();
      stopProgram(child);
      resolve(value);
    };
    const timer = setTimeout(() => finish(null), timeoutMs);
    const send = (msg: Record<string, unknown>) => child.stdin.write(`${JSON.stringify(msg)}\n`);
    const lines = readline.createInterface({ input: child.stdout, crlfDelay: Infinity });
    lines.on('line', (line) => {
      let msg: { id?: unknown; method?: unknown; result?: unknown; error?: unknown };
      try {
        msg = JSON.parse(line);
      } catch {
        return;
      }
      if (msg.method !== undefined) return;
      if (msg.id === 1) {
        if (msg.error) return finish(null);
        send({ method: 'initialized' });
        send({ id: ACCOUNT_READ_ID, method: 'account/read', params: { refreshToken: false } });
      } else if (msg.id === ACCOUNT_READ_ID) {
        finish(msg.error ? null : msg.result);
      }
    });
    child.on('error', () => finish(null));
    child.on('close', () => finish(null));
    child.stdin.on('error', () => finish(null));
    send({ id: 1, method: 'initialize', params: { clientInfo: CODEX_CLIENT_INFO, capabilities: { experimentalApi: true, requestAttestation: false } } });
  });
}
