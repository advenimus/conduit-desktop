import { EventEmitter } from 'node:events';
import { PassThrough } from 'node:stream';
import { afterEach, describe, expect, it, vi } from 'vitest';

const spawned = vi.hoisted(() => ({ options: [] as { stdio?: unknown }[] }));

vi.mock('node:child_process', async (importOriginal) => {
  const actual = await importOriginal<typeof import('node:child_process')>();
  const spawn = (_cmd: string, _args: string[], options: { stdio?: unknown }) => {
    spawned.options.push(options);
    const child = Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: null });
    setImmediate(() => child.emit('close'));
    return child;
  };
  return { ...actual, default: { ...actual, spawn }, spawn };
});

const { CodexRpc } = await import('../codex-rpc.js');
const { CodexAppServer } = await import('../codex-app-server.js');

const PROMPT = 'deploy with password hunter2 to web-01';

function fakeProcess() {
  return Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough() });
}

function logged(): string {
  const spies = [console.log, console.warn, console.error, console.info, console.debug] as unknown as { mock?: { calls: unknown[][] } }[];
  return spies.flatMap((s) => s.mock?.calls ?? []).map((args) => args.map(String).join(' ')).join('\n');
}

afterEach(() => vi.restoreAllMocks());

describe("Codex's output and the app log", () => {
  it('writes none of the text of a line Codex sends that is not JSON', async () => {
    for (const level of ['log', 'warn', 'error', 'info', 'debug'] as const) vi.spyOn(console, level).mockImplementation(() => {});
    const child = fakeProcess();
    new CodexRpc(child, { notification: () => {}, serverRequest: () => ({ result: {} }), exit: () => {} });
    child.stdout.write(`${PROMPT}\n`);
    await new Promise((r) => setImmediate(r));
    expect(logged()).not.toContain('hunter2');
    expect(logged()).toContain('not JSON');
  });

  it("starts Codex with its stderr ignored, so Codex's own tracing never reaches the log", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    await expect(CodexAppServer.start('codex', {}, '/tmp')).rejects.toThrow('Codex stopped');
    expect(spawned.options.at(-1)?.stdio).toEqual(['pipe', 'pipe', 'ignore']);
  });
});
