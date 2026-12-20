// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';

vi.mock('node-pty', () => ({}));

const { CommandExecutor } = await import('../executor.js');

function exited(session: { once(event: 'exit', cb: () => void): unknown }): Promise<void> {
  return new Promise((resolve) => session.once('exit', resolve));
}

describe.skipIf(process.platform === 'win32')('CommandExecutor.runningCount', () => {
  it('counts only commands that have not finished', async () => {
    const executor = new CommandExecutor();
    expect(executor.runningCount()).toBe(0);
    executor.execute('long', { command: 'sleep 30', runAsMode: 'current' });
    const quick = executor.execute('quick', { command: 'true', runAsMode: 'current' });
    expect(executor.runningCount()).toBe(2);
    await exited(quick);
    expect(executor.runningCount()).toBe(1);
    executor.closeAll();
    expect(executor.runningCount()).toBe(0);
  });
});

describe.skipIf(process.platform === 'win32')('CommandExecutor session ends', () => {
  function watched() {
    const executor = new CommandExecutor();
    const ended: string[] = [];
    executor.onSessionEnded((id) => ended.push(id));
    return { executor, ended };
  }

  it('reports a command that finishes on its own, once', async () => {
    const { executor, ended } = watched();
    await exited(executor.execute('quick', { command: 'true', runAsMode: 'current' }));
    executor.close('quick');
    expect(ended).toEqual(['quick']);
  });

  it('reports a command that could not start', async () => {
    const { executor, ended } = watched();
    const session = executor.execute('broken', { command: 'true', runAsMode: 'current', shell: '/nonexistent/shell' });
    await new Promise((resolve) => session.once('error', resolve));
    expect(ended).toEqual(['broken']);
    executor.closeAll();
  });

  it('reports a command cancelled by its user or an agent, and a run replaced by a rerun under the same id', () => {
    const { executor, ended } = watched();
    executor.execute('long', { command: 'sleep 30', runAsMode: 'current' });
    executor.close('long');
    executor.execute('tab', { command: 'sleep 30', runAsMode: 'current' });
    executor.execute('tab', { command: 'sleep 30', runAsMode: 'current' });
    expect(ended).toEqual(['long', 'tab']);
    executor.closeAll();
    expect(ended).toEqual(['long', 'tab', 'tab']);
  });
});
