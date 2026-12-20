// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import { stopProgram, treeKillArgs, type StopProgramDeps } from '../stop-program.js';

function child(over: { pid?: number | undefined; exitCode?: number | null; signalCode?: NodeJS.Signals | null } = {}) {
  return { pid: 4242, exitCode: null, signalCode: null, kill: vi.fn(() => true), ...over };
}

function deps(platform: NodeJS.Platform, fails = false): StopProgramDeps & { ran: Array<readonly string[]> } {
  const ran: Array<readonly string[]> = [];
  return {
    ran,
    platform,
    taskkill: (args, done) => {
      ran.push(args);
      done(fails ? new Error('taskkill failed') : null);
    },
  };
}

describe('stopping a provider program', () => {
  it('stops the whole tree on Windows, where the program runs under cmd.exe', () => {
    const program = child();
    const windows = deps('win32');
    stopProgram(program, windows);
    expect(windows.ran).toEqual([['/pid', '4242', '/T', '/F']]);
    expect(program.kill).not.toHaveBeenCalled();
  });

  it('kills the process itself elsewhere, where it is the program', () => {
    for (const platform of ['darwin', 'linux'] as const) {
      const program = child();
      const other = deps(platform);
      stopProgram(program, other);
      expect(other.ran).toEqual([]);
      expect(program.kill).toHaveBeenCalledTimes(1);
    }
  });

  it('kills the process itself when taskkill could not stop the tree, and says so', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const program = child();
    stopProgram(program, deps('win32', true));
    expect(program.kill).toHaveBeenCalledTimes(1);
    expect(warn).toHaveBeenCalledWith('[providers] taskkill could not stop a program; only its own process is stopped', { name: 'Error' });
    warn.mockRestore();
  });

  it('leaves a program that already ended, or never started, alone', () => {
    const windows = deps('win32');
    stopProgram(child({ exitCode: 0 }), windows);
    stopProgram(child({ signalCode: 'SIGTERM' }), windows);
    expect(windows.ran).toEqual([]);
    const unstarted = child({ pid: undefined });
    stopProgram(unstarted, windows);
    expect(windows.ran).toEqual([]);
    expect(unstarted.kill).toHaveBeenCalledTimes(1);
  });

  it('names the process and its children to taskkill, forcing them', () => {
    expect(treeKillArgs(7)).toEqual(['/pid', '7', '/T', '/F']);
  });
});
