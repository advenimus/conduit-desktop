// Runs a provider program once: the input written to it, its output read whole, stopped after a time
// limit. Nothing it prints is logged, since its input and output carry the user's words.

import { spawn } from 'node:child_process';

/** More than any title reply; a program that prints more is stopped. */
const OUTPUT_MAX = 1024 * 1024;

export interface OneShot {
  executable: string;
  args: readonly string[];
  env: Record<string, string>;
  cwd: string;
  /** Written to the program's input, which is then closed. */
  input: string;
  timeoutMs: number;
}

export class OneShotError extends Error {
  override readonly name = 'OneShotError';
}

/** An npm-installed program on Windows is a .cmd file, which runs through the shell, so each argument is quoted for it. */
function launch(executable: string, args: readonly string[]): { args: string[]; shell: boolean } {
  const shell = process.platform === 'win32' && executable.toLowerCase().endsWith('.cmd');
  return { shell, args: shell ? args.map((a) => `"${a.replace(/"/g, '""')}"`) : [...args] };
}

/** The program's output when it exits with 0; rejects when it fails, prints too much or runs past the limit. */
export function runOneShot({ executable, args, env, cwd, input, timeoutMs }: OneShot): Promise<string> {
  return new Promise((resolve, reject) => {
    const how = launch(executable, args);
    const child = spawn(how.shell ? `"${executable}"` : executable, how.args, { env, cwd, shell: how.shell, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true });
    const chunks: Buffer[] = [];
    let size = 0;
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    // Settled at once, not when the output closes: a process the program started may still hold it open.
    const stop = (why: string) => {
      settle(() => reject(new OneShotError(why)));
      child.stdout.destroy();
      child.kill();
    };
    const timer = setTimeout(() => stop(`it ran past ${timeoutMs} ms`), timeoutMs);
    child.stdout.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > OUTPUT_MAX) stop('it printed too much');
      else chunks.push(chunk);
    });
    child.on('error', (err) => settle(() => reject(new OneShotError(`it did not start (${err.name})`))));
    child.on('close', (code, signal) =>
      settle(() => {
        if (code !== 0) reject(new OneShotError(signal ? `it stopped on ${signal}` : `it exited with ${code}`));
        else resolve(Buffer.concat(chunks).toString('utf8'));
      }),
    );
    // A program that exits before reading its input closes the pipe; its exit code says what happened.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
