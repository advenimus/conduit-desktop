// Runs a provider program once for a naming run: the input written to it, its output read line by line
// as it comes, stopped after a time limit, and killed at the first line that is a call of any kind.
// Nothing it prints is logged, since its input and output carry the user's words.

import { spawn, type ChildProcessWithoutNullStreams } from 'node:child_process';
import readline from 'node:readline';
import type { NamingStep } from './chat-naming-commands.js';
import { stopProgram } from '../ai/providers/stop-program.js';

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
  /** What each line of output means for the run. */
  read(line: string): NamingStep;
}

export class OneShotError extends Error {
  override readonly name = 'OneShotError';
}

/** The run tried to use a tool (or did not start bare): it was killed and its reply is not used. */
export class NamingStopped extends Error {
  override readonly name = 'NamingStopped';
}

/** An npm-installed program on Windows is a .cmd file, which runs through the shell, so each argument is quoted for it. */
export function spawnProgram(executable: string, args: readonly string[], env: Record<string, string>, cwd: string): ChildProcessWithoutNullStreams {
  const shell = process.platform === 'win32' && executable.toLowerCase().endsWith('.cmd');
  const quoted = shell ? args.map((a) => `"${a.replace(/"/g, '""')}"`) : [...args];
  return spawn(shell ? `"${executable}"` : executable, quoted, { env, cwd, shell, stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true }) as unknown as ChildProcessWithoutNullStreams;
}

/** The reply text when the program exits with 0 having given one; rejects when it fails, tries a tool, prints too much or runs past the limit. */
export function runOneShot({ executable, args, env, cwd, input, timeoutMs, read }: OneShot): Promise<string | null> {
  return new Promise((resolve, reject) => {
    const child = spawnProgram(executable, args, env, cwd);
    let text: string | null = null;
    let size = 0;
    let settled = false;
    const settle = (finish: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      finish();
    };
    // Settled at once, not when the output closes: a process the program started may still hold it open.
    const stop = (error: Error) => {
      settle(() => reject(error));
      child.stdout.destroy();
      stopProgram(child);
    };
    const timer = setTimeout(() => stop(new OneShotError(`it ran past ${timeoutMs} ms`)), timeoutMs);
    readline.createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', (line) => {
      if (settled) return;
      size += line.length;
      if (size > OUTPUT_MAX) return stop(new OneShotError('it printed too much'));
      const step = read(line);
      if (step.kind === 'stop') stop(new NamingStopped(step.why));
      else if (step.kind === 'text') text = step.text;
      else if (step.kind === 'failed') text = null;
    });
    child.on('error', (err) => settle(() => reject(new OneShotError(`it did not start (${err.name})`))));
    child.on('close', (code, signal) =>
      settle(() => {
        if (code !== 0) reject(new OneShotError(signal ? `it stopped on ${signal}` : `it exited with ${code}`));
        else resolve(text);
      }),
    );
    // A program that exits before reading its input closes the pipe; its exit code says what happened.
    child.stdin.on('error', () => {});
    child.stdin.end(input);
  });
}
