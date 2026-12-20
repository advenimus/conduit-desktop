// @vitest-environment node
// On Windows a local terminal talks to node-pty through named pipes. patches/node-pty+1.1.0.patch
// keeps them private to the user: unguessable names, a descriptor that admits only this user, and a
// relay that serves the terminal's output only to the reader holding the terminal's own key.
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';
import { afterEach, describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { WindowsPtyAgent } = require('node-pty/lib/windowsPtyAgent.js') as {
  WindowsPtyAgent: { prototype: { _generatePipeName(): string } };
};
const { ConoutConnection } = require('node-pty/lib/windowsConoutConnection.js') as {
  ConoutConnection: new (pipeName: string, useConptyDll: boolean) => {
    onReady(cb: () => void): void;
    connectSocket(socket: net.Socket): void;
  };
};
const nodePtyRoot = path.dirname(path.dirname(require.resolve('node-pty/lib/windowsPtyAgent.js')));

const cleanups: Array<() => unknown> = [];
afterEach(async () => {
  for (const c of cleanups.splice(0).reverse()) await c();
});

function collect(socket: net.Socket): { text: () => string; closed: Promise<void> } {
  let text = '';
  socket.on('data', (d) => { text += d.toString(); });
  socket.on('error', () => {});
  const closed = new Promise<void>((resolve) => socket.once('close', () => resolve()));
  return { text: () => text, closed };
}

function connected(socket: net.Socket): Promise<void> {
  return new Promise((resolve) => socket.once('connect', () => resolve()));
}

describe("a Windows terminal's pipes", () => {
  it('get names nobody can guess', () => {
    const a = WindowsPtyAgent.prototype._generatePipeName();
    const b = WindowsPtyAgent.prototype._generatePipeName();
    expect(a).toMatch(/^conpty-[0-9a-f]{32}$/);
    expect(b).not.toBe(a);
  });

  it('are created for this user only, and never for other computers', () => {
    const source = fs.readFileSync(path.join(nodePtyRoot, 'src/win/conpty.cc'), 'utf8');
    const create = source.slice(source.indexOf('bool createDataServerPipe('), source.indexOf('HANDLE LoadConptyDll('));
    expect(create).toContain('PIPE_REJECT_REMOTE_CLIENTS');
    expect(create).toContain('FILE_FLAG_FIRST_PIPE_INSTANCE');
    expect(create).toMatch(/nMaxInstances=\*\/1,/);
    expect(create).toMatch(/sa\.lpSecurityDescriptor = \w+/);
    expect(create).toContain('LocalFree(');
    expect(source).toContain('TokenUser');
    expect(source).toContain('D:P(A;;GA;;;');
  });

  it("relay the terminal's output only to the terminal's own reader, then take no one else", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-pipe-'));
    cleanups.push(() => fs.rmSync(dir, { recursive: true, force: true }));
    const conoutPath = path.join(dir, 'conout');

    let shellSide: net.Socket | undefined;
    const shellConnected = new Promise<void>((resolve) => {
      const conout = net.createServer((s) => { shellSide = s; resolve(); });
      conout.listen(conoutPath);
      cleanups.push(() => new Promise((r) => conout.close(() => r(undefined))));
    });

    const relay = new ConoutConnection(conoutPath, false);
    cleanups.push(() => (relay as unknown as { _worker: { terminate(): Promise<number> } })._worker.terminate());
    await new Promise<void>((resolve) => relay.onReady(resolve));
    await shellConnected;

    const silent = net.connect(conoutPath + '-worker');
    const silentSeen = collect(silent);
    await connected(silent);
    const guesser = net.connect(conoutPath + '-worker');
    const guesserSeen = collect(guesser);
    await connected(guesser);
    guesser.write('0'.repeat(64));
    await guesserSeen.closed;

    const reader = new net.Socket();
    const readerSeen = collect(reader);
    relay.connectSocket(reader);
    cleanups.push(() => { reader.destroy(); silent.destroy(); });
    await connected(reader);

    shellSide!.write('terminal output');
    await expect.poll(() => readerSeen.text(), { timeout: 5000 }).toBe('terminal output');
    expect(silentSeen.text()).toBe('');
    expect(guesserSeen.text()).toBe('');

    const late = net.connect(conoutPath + '-worker');
    const lateError = await new Promise<NodeJS.ErrnoException | null>((resolve) => {
      late.once('error', resolve);
      late.once('connect', () => { late.destroy(); resolve(null); });
    });
    expect(lateError?.code).toMatch(/ENOENT|ECONNREFUSED/);
  });
});
