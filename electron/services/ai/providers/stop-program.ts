// Stops a provider program Conduit gave up on, with everything it started. On Windows an
// npm-installed program is a .cmd file that runs through cmd.exe, and killing the child stops only
// cmd.exe while the program it started runs on; taskkill stops the whole tree.

import { execFile, type ChildProcess } from 'node:child_process';

export interface StopProgramDeps {
  platform: NodeJS.Platform;
  /** Runs taskkill; told when it could not stop the tree. */
  taskkill(args: readonly string[], done: (err: Error | null) => void): void;
}

const APP_DEPS: StopProgramDeps = {
  platform: process.platform,
  taskkill: (args, done) => execFile('taskkill', [...args], { windowsHide: true }, (err) => done(err)),
};

/** The taskkill arguments that stop a process and every process it started. */
export const treeKillArgs = (pid: number): string[] => ['/pid', String(pid), '/T', '/F'];

export function stopProgram(child: Pick<ChildProcess, 'pid' | 'exitCode' | 'signalCode' | 'kill'>, deps: StopProgramDeps = APP_DEPS): void {
  if (child.exitCode !== null || child.signalCode !== null) return;
  const pid = child.pid;
  if (deps.platform !== 'win32' || pid === undefined) {
    child.kill();
    return;
  }
  deps.taskkill(treeKillArgs(pid), (err) => {
    if (!err) return;
    console.warn('[providers] taskkill could not stop a program; only its own process is stopped', { name: err.name });
    child.kill();
  });
}
