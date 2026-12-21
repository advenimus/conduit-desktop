// @vitest-environment node
import { EventEmitter } from 'node:events';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const helper = vi.hoisted(() => ({ current: null as unknown as FakeHelper }));

vi.mock('node:child_process', () => {
  const mocked = { spawn: () => helper.current };
  return { ...mocked, default: mocked };
});
vi.mock('../engines/factory.js', () => ({ getFreeRdpBinaryPath: () => '/nowhere/conduit-freerdp' }));
vi.mock('../../dns-resolver.js', () => ({ resolveHostname: async (host: string) => host }));
vi.mock('../../env-config.js', () => ({ getDataDir: () => '/nowhere' }));

import { FreeRdpEngine } from '../engines/freerdp.js';

const MSG_CONNECTED = 0x01;
const MSG_DISCONNECTED = 0x03;

class FakeHelper extends EventEmitter {
  readonly stdout = new EventEmitter();
  readonly stderr = new EventEmitter();
  readonly stdin = Object.assign(new EventEmitter(), { writable: true, write: () => true });
  readonly kill = vi.fn(() => true);

  send(type: number, body: unknown): void {
    const payload = Buffer.from(JSON.stringify(body));
    const header = Buffer.alloc(8);
    header.writeUInt32LE(type, 0);
    header.writeUInt32LE(payload.length, 4);
    this.stdout.emit('data', Buffer.concat([header, payload]));
  }
}

async function openSession(onClose: (reason: string | null) => void): Promise<void> {
  const config = { host: 'pc01', port: 3389, username: 'u', password: 'p', width: 800, height: 600 };
  const connected = new FreeRdpEngine().connect(config as never, () => {}, onClose as never);
  await vi.waitFor(() => expect(helper.current.listenerCount('exit')).toBe(1));
  await Promise.resolve();
  helper.current.send(MSG_CONNECTED, { width: 800, height: 600 });
  await connected;
}

describe('how the FreeRDP engine reports the end of a session', () => {
  beforeEach(() => {
    helper.current = new FakeHelper();
    vi.spyOn(console, 'log').mockImplementation(() => {});
  });

  it('keeps the reason the helper gave when stopping the helper makes it exit', async () => {
    const onClose = vi.fn();
    await openSession(onClose);

    helper.current.send(MSG_DISCONNECTED, { error: 'The server moved this session.' });
    helper.current.emit('exit', null, 'SIGTERM');

    expect(helper.current.kill).toHaveBeenCalledOnce();
    expect(onClose.mock.calls).toEqual([['The server moved this session.']]);
  });

  it('reports a helper that stops without a word', async () => {
    const onClose = vi.fn();
    await openSession(onClose);

    helper.current.emit('exit', 1, null);

    expect(onClose.mock.calls).toEqual([['Process exited with code 1']]);
  });
});
