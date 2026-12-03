// @vitest-environment node
// On Windows, closing a terminal asks a short-lived helper for the shell's console processes.
// node-pty started it with child_process.fork, which in Electron's main process starts the Conduit
// program as Node; patches/node-pty+1.1.0.patch starts it as an Electron utility process there.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it, vi } from 'vitest';

const require = createRequire(import.meta.url);
const { startConsoleListAgent } = require('node-pty/lib/conpty_console_list_start.js') as {
  startConsoleListAgent(agentPath: string, args: string[], electron: unknown): { onMessage(cb: (m: unknown) => void): void; kill(): void };
};
const nodePtyLib = path.dirname(require.resolve('node-pty/lib/windowsPtyAgent.js'));

const dirs: string[] = [];
afterEach(() => {
  for (const d of dirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
});

describe("the Windows terminal's console list helper", () => {
  it("runs as an Electron utility process in Electron's main process, and reports what it sends", () => {
    let onMessage: ((m: unknown) => void) | undefined;
    const child = { on: vi.fn((event: string, cb: (m: unknown) => void) => { if (event === 'message') onMessage = cb; }), kill: vi.fn() };
    const fork = vi.fn(() => child);
    const agent = startConsoleListAgent('/app/lib/conpty_console_list_agent.js', ['4242'], { utilityProcess: { fork } });

    expect(fork).toHaveBeenCalledWith('/app/lib/conpty_console_list_agent.js', ['4242'], expect.objectContaining({ serviceName: expect.any(String) }));
    const seen: unknown[] = [];
    agent.onMessage((m) => seen.push(m));
    onMessage?.({ consoleProcessList: [4242, 4243] });
    expect(seen).toEqual([{ consoleProcessList: [4242, 4243] }]);
    agent.kill();
    expect(child.kill).toHaveBeenCalled();
  });

  it('runs as a forked Node process outside Electron', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-console-list-'));
    dirs.push(dir);
    const script = path.join(dir, 'agent.js');
    fs.writeFileSync(script, "process.send({ consoleProcessList: [Number(process.argv[2])] }); process.exit(0);\n");
    const agent = startConsoleListAgent(script, ['77'], null);
    const message = await new Promise((resolve) => agent.onMessage(resolve));
    expect(message).toEqual({ consoleProcessList: [77] });
  });

  it('is started through that helper, never with child_process.fork directly', () => {
    const agent = fs.readFileSync(path.join(nodePtyLib, 'windowsPtyAgent.js'), 'utf8');
    expect(agent).not.toMatch(/child_process_1\.fork\(|\.fork\)\(/);
    expect(agent).toMatch(/startConsoleListAgent\)?\(/);
    const listAgent = fs.readFileSync(path.join(nodePtyLib, 'conpty_console_list_agent.js'), 'utf8');
    expect(listAgent).toContain('process.parentPort');
  });
});
