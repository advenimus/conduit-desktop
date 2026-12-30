// @vitest-environment node
/** The engine on a stand-in helper process: what it makes of the messages on the helper's stdout. */
import { EventEmitter, once } from 'node:events';
import { PassThrough } from 'node:stream';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { RdpBitmapUpdate } from '../engine.js';

const spawned = vi.hoisted(() => ({ helper: null as unknown }));

vi.mock('node:child_process', () => ({ spawn: () => spawned.helper }));
vi.mock('../engines/factory.js', () => ({ getFreeRdpBinaryPath: () => '/helper/conduit-freerdp' }));
vi.mock('../../dns-resolver.js', () => ({ resolveHostname: async (host: string) => host }));
vi.mock('../../env-config.js', () => ({ getDataDir: () => '/data' }));

const { FreeRdpEngine } = await import('../engines/freerdp.js');

const CONFIG = { host: 'desk.test', port: 3389, username: 'u', password: 'p', width: 4, height: 2, enableNla: false, skipCertVerification: true };
const CONNECTED = 0x01;
const PICTURE = 0x02;
const DISCONNECTED = 0x03;
const CERTIFICATE = 0x0e;
const FAILED = 0xff;

const newHelper = () => Object.assign(new EventEmitter(), { stdin: new PassThrough(), stdout: new PassThrough(), stderr: new PassThrough(), kill: vi.fn() });
let helper: ReturnType<typeof newHelper>;

function message(type: number, payload: Buffer, length = payload.length): Buffer {
  const header = Buffer.alloc(8);
  header.writeUInt32LE(type, 0);
  header.writeUInt32LE(length, 4);
  return Buffer.concat([header, payload]);
}

function picture(x: number, y: number, width: number, height: number, value: number): Buffer {
  const place = Buffer.alloc(8);
  [x, y, width, height].forEach((n, i) => place.writeUInt16LE(n, i * 2));
  return message(PICTURE, Buffer.concat([place, Buffer.alloc(width * height * 4, value)]));
}

const json = (type: number, value: object) => message(type, Buffer.from(JSON.stringify(value)));
const connected = json(CONNECTED, { width: 4, height: 2 });

/** Resolves once the helper has its connect command, which it waits for before it says anything. */
async function open() {
  const pictures: RdpBitmapUpdate[] = [];
  const closed: (string | null)[] = [];
  const onPurpose: boolean[] = [];
  const engine = new FreeRdpEngine();
  const connecting = engine.connect(CONFIG, (update) => pictures.push(update), (error, ended) => {
    closed.push(error);
    onPurpose.push(ended);
  });
  await once(helper.stdin, 'data');
  return { engine, pictures, closed, onPurpose, connecting };
}

/** A pipe hands its bytes on in the next turn. */
async function sends(...bytes: Buffer[]): Promise<void> {
  for (const b of bytes) helper.stdout.write(b);
  await new Promise((resolve) => setImmediate(resolve));
}

beforeEach(() => {
  helper = newHelper();
  spawned.helper = helper;
  for (const level of ['log', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
});

describe('a picture from the helper', () => {
  it('reaches the session with its place and its pixels', async () => {
    const { pictures, connecting } = await open();
    await sends(connected, picture(1, 0, 2, 2, 7), picture(0, 1, 1, 1, 9));

    expect(await connecting).toEqual({ width: 4, height: 2 });
    expect(pictures).toEqual([
      { x: 1, y: 0, width: 2, height: 2, data: Buffer.alloc(16, 7) },
      { x: 0, y: 1, width: 1, height: 1, data: Buffer.alloc(4, 9) },
    ]);
  });

  it('brings no memory but its own, which a window would be sent as well', async () => {
    const { pictures } = await open();
    await sends(connected, picture(0, 0, 1, 1, 7));
    expect(pictures[0].data.buffer.byteLength).toBeLessThanOrEqual(8 + 4);
  });
});

/** Its length says the place in the helper's stream is lost, so nothing after it can be read. */
describe('a message longer than the helper ever sends', () => {
  const tooLong = message(PICTURE, Buffer.alloc(0), 8 + 8192 * 8192 * 4 + 1);
  const UNREADABLE = 'The remote desktop helper sent something Conduit could not read.';

  it('ends the session with a plain reason, once, and stops the helper', async () => {
    const { closed, onPurpose } = await open();
    await sends(connected, tooLong);
    expect(closed).toEqual([UNREADABLE]);
    expect(onPurpose).toEqual([false]);
    expect(helper.kill).toHaveBeenCalledWith('SIGKILL');

    helper.emit('exit', null, 'SIGKILL');
    expect(closed).toEqual([UNREADABLE]);
  });

  it('is the last thing read, in the same piece and in later ones', async () => {
    const { pictures } = await open();
    await sends(connected, Buffer.concat([picture(0, 0, 1, 1, 7), tooLong, picture(0, 0, 1, 1, 8)]), picture(0, 0, 1, 1, 9));
    expect(pictures.map((p) => p.data[0])).toEqual([7]);
  });

  it('before the connect reply fails the connecting and stops the helper', async () => {
    const { closed, connecting } = await open();
    const failed = expect(connecting).rejects.toThrow(UNREADABLE);
    await sends(tooLong, connected);
    await failed;
    expect(helper.kill).toHaveBeenCalledWith('SIGKILL');
    expect(closed).toEqual([]);
  });
});

/** The helper only notes a SIGTERM and goes on waiting for its next command, so only SIGKILL stops it. */
describe('the helper process', () => {
  const stopped = () => {
    expect(helper.kill).toHaveBeenCalledWith('SIGKILL');
    helper.emit('exit', null, 'SIGKILL');
  };

  it('is stopped when the server ends the session, which hears the reason once', async () => {
    const { closed } = await open();
    await sends(connected, json(DISCONNECTED, { error: 'Another user signed in' }));
    stopped();
    expect(closed).toEqual(['Another user signed in']);
  });

  it('is stopped when the connection fails, which is no session that ended', async () => {
    const { closed, connecting } = await open();
    const failed = expect(connecting).rejects.toThrow('No such host');
    await sends(json(FAILED, { message: 'No such host' }));
    await failed;
    stopped();
    expect(closed).toEqual([]);
  });

  it('is stopped when its connect reply cannot be read', async () => {
    const { closed, connecting } = await open();
    const failed = expect(connecting).rejects.toThrow('unreadable connect reply');
    await sends(message(CONNECTED, Buffer.from('no json')));
    await failed;
    stopped();
    expect(closed).toEqual([]);
  });

  it('is stopped when it asks about a certificate in a way that cannot be answered', async () => {
    const { connecting } = await open();
    const failed = expect(connecting).rejects.toThrow('exited unexpectedly');
    await sends(json(CERTIFICATE, { host: 'desk.test' }));
    stopped();
    await failed;
  });

  it('is stopped when it does not leave within 3 seconds of being asked', async () => {
    const { engine } = await open();
    await sends(connected);
    vi.useFakeTimers();
    try {
      const closing = engine.close();
      await vi.advanceTimersByTimeAsync(2_900);
      expect(helper.kill).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(200);
      stopped();
      await closing;
    } finally {
      vi.useRealTimers();
    }
  });

  it('that dies by itself ends the session with its exit code', async () => {
    const { closed } = await open();
    await sends(connected);
    helper.emit('exit', 1, null);
    expect(closed).toEqual(['Process exited with code 1']);
  });
});

describe('a session the server ends', () => {
  it.each([
    ['an administrator signed it out', 0x2],
    ['its user disconnected it', 0xb],
    ['its user signed out', 0xc],
  ])('was ended on purpose when %s', async (_, errorInfo) => {
    const { closed, onPurpose } = await open();
    await sends(connected, json(DISCONNECTED, { error: null, errorInfo }));
    helper.emit('exit', null, 'SIGKILL');

    expect(closed).toEqual([null]);
    expect(onPurpose).toEqual([true]);
  });

  it.each([
    ['the server disconnects it and may have given no reason', { error: null, errorInfo: 0x1 }],
    ['the server gives another code, such as an idle limit', { error: null, errorInfo: 0x3 }],
    ['a dropped link or an older helper gives none', { error: null }],
    ['it also names a failure', { error: 'The link failed', errorInfo: 0xc }],
  ])('was not ended on purpose when %s', async (_, disconnected) => {
    const { onPurpose } = await open();
    await sends(connected, json(DISCONNECTED, disconnected));

    expect(onPurpose).toEqual([false]);
  });

  it('was not ended on purpose when the helper leaves without a word', async () => {
    const { closed, onPurpose } = await open();
    await sends(connected);
    helper.emit('exit', 0, null);

    expect([closed, onPurpose]).toEqual([[null], [false]]);
  });
});
