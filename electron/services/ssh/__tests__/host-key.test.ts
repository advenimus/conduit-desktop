import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { EventEmitter } from 'node:events';
import type { IdentityCheck, ServerIdentity } from '../../host-trust/host-trust.js';
import { HostTrust } from '../../host-trust/host-trust.js';
import type { KnownHost, KnownHostsLookup, ServerProtocol } from '../../host-trust/known-hosts.js';
import { sshFingerprint } from '../../host-trust/server-identity.js';

class FakeClient extends EventEmitter {
  connectOpts: Record<string, unknown> | null = null;
  ended = false;

  constructor() {
    super();
    instances.push(this);
  }

  connect(opts: Record<string, unknown>) {
    this.connectOpts = opts;
  }

  shell() {}

  end() {
    this.ended = true;
  }

  /** What ssh2 does with the server's key: asks hostVerifier, and fails the handshake when it says no. */
  offerKey(key: Buffer): Promise<boolean> {
    const verifier = this.connectOpts?.hostVerifier as (key: Buffer, verify: (ok: boolean) => void) => unknown;
    return new Promise((resolve) => {
      const ret = verifier(key, (ok) => {
        if (!ok) this.emit('error', Object.assign(new Error('Host denied (verification failed)'), { level: 'handshake' }));
        resolve(ok);
      });
      if (ret !== undefined) throw new Error('hostVerifier must answer through its callback');
    });
  }
}

const instances: FakeClient[] = [];

vi.mock('ssh2', () => ({ Client: FakeClient }));
vi.mock('../../dns-resolver.js', () => ({ resolveHostname: vi.fn(async (host: string) => host) }));

const { SshSession } = await import('../client.js');

function keyBlob(type: string, body: string): Buffer {
  const name = Buffer.from(type);
  const len = Buffer.alloc(4);
  len.writeUInt32BE(name.length);
  return Buffer.concat([len, name, Buffer.from(body)]);
}

const KEY = keyBlob('ssh-ed25519', 'the real server');
const OTHER_KEY = keyBlob('ssh-ed25519', 'someone in the middle');

class MemoryStore implements KnownHostsLookup {
  hosts = new Map<string, KnownHost>();
  get(protocol: ServerProtocol, host: string, port: number): KnownHost | null {
    return this.hosts.get(`${protocol} ${host}:${port}`) ?? null;
  }
  remember(protocol: ServerProtocol, host: string, port: number, known: KnownHost): void {
    this.hosts.set(`${protocol} ${host}:${port}`, known);
  }
}

async function flush() {
  for (let i = 0; i < 5; i++) await Promise.resolve();
}

async function startSession(checkIdentity: IdentityCheck | undefined) {
  const session = new SshSession({
    host: 'server.example',
    port: 22,
    auth: { type: 'password', username: 'root', password: 'hunter2' },
    checkIdentity,
  });
  const connected = session.connect();
  connected.catch(() => {});
  await flush();
  return { session, connected, client: instances[instances.length - 1] };
}

describe('SshSession checks the server host key', () => {
  beforeEach(() => {
    instances.length = 0;
  });

  it('answers through the async hostVerifier callback, never by accepting every key', async () => {
    const { client } = await startSession(async () => ({ trusted: true }));
    const verifier = client.connectOpts?.hostVerifier as (key: Buffer, verify: (ok: boolean) => void) => unknown;
    expect(verifier.length).toBe(2);
    expect(verifier(KEY, () => {})).toBeUndefined();
  });

  it('connects when the check trusts the key, and gives the check the host, port and fingerprint', async () => {
    const seen: ServerIdentity[] = [];
    const { client } = await startSession(async (identity) => {
      seen.push(identity);
      return { trusted: true };
    });
    await expect(client.offerKey(KEY)).resolves.toBe(true);
    expect(seen).toEqual([
      { protocol: 'ssh', hop: 'target', host: 'server.example', port: 22, fingerprint: sshFingerprint(KEY), description: 'ssh-ed25519' },
    ]);
  });

  it('refuses a host whose stored fingerprint differs, with the reason as the error', async () => {
    const store = new MemoryStore();
    store.remember('ssh', 'server.example', 22, { fingerprint: sshFingerprint(KEY), description: 'ssh-ed25519', trustedAt: '2026-01-01T00:00:00.000Z' });
    const prompts = { request: vi.fn(async () => 'cancel' as const) };
    const trust = new HostTrust(store, prompts);

    const { client, connected } = await startSession(trust.forUser('Web server'));
    await expect(client.offerKey(OTHER_KEY)).resolves.toBe(false);
    await expect(connected).rejects.toThrow(/did not trust the host key of server\.example:22/);
    expect(prompts.request).toHaveBeenCalledWith(expect.objectContaining({ kind: 'changed', fingerprint: sshFingerprint(OTHER_KEY) }), expect.anything());
    expect(store.get('ssh', 'server.example', 22)?.fingerprint).toBe(sshFingerprint(KEY));
  });

  it('refuses an agent connection to a host whose key changed, without asking anyone', async () => {
    const store = new MemoryStore();
    store.remember('ssh', 'server.example', 22, { fingerprint: sshFingerprint(KEY), description: 'ssh-ed25519', trustedAt: '2026-01-01T00:00:00.000Z' });
    const ask = vi.fn(async () => ({ allowed: true as const }));
    const trust = new HostTrust(store, { request: vi.fn() });

    const { client, connected } = await startSession(trust.forAgent(ask));
    await expect(client.offerKey(OTHER_KEY)).resolves.toBe(false);
    await expect(connected).rejects.toThrow(/is not the one trusted on this device/);
    expect(ask).not.toHaveBeenCalled();
  });

  it('does not trust an unknown key on an agent connection without the user', async () => {
    const store = new MemoryStore();
    const ask = vi.fn(async () => ({ allowed: false as const, message: 'The user did not trust it.' }));
    const trust = new HostTrust(store, { request: vi.fn() });

    const { client, connected } = await startSession(trust.forAgent(ask));
    await expect(client.offerKey(KEY)).resolves.toBe(false);
    await expect(connected).rejects.toThrow('The user did not trust it.');
    expect(ask).toHaveBeenCalledOnce();
    expect(store.get('ssh', 'server.example', 22)).toBeNull();
  });

  it('remembers an unknown key the user allowed for an agent connection', async () => {
    const store = new MemoryStore();
    const trust = new HostTrust(store, { request: vi.fn() });
    const { client } = await startSession(trust.forAgent(async () => ({ allowed: true })));
    await expect(client.offerKey(KEY)).resolves.toBe(true);
    expect(store.get('ssh', 'server.example', 22)?.fingerprint).toBe(sshFingerprint(KEY));
  });

  it('refuses every key when the connection was opened without a check', async () => {
    const { client, connected } = await startSession(undefined);
    await expect(client.offerKey(KEY)).resolves.toBe(false);
    await expect(connected).rejects.toThrow(/could not check the host key of server\.example:22/);
  });

  it('takes the question down when the handshake fails while it is open', async () => {
    let stopped: AbortSignal | null = null;
    const { client, connected } = await startSession((_identity, signal) => {
      stopped = signal;
      return new Promise(() => {});
    });
    void client.offerKey(KEY);
    await flush();
    expect(stopped!.aborted).toBe(false);
    client.emit('error', new Error('Connection reset'));
    await expect(connected).rejects.toThrow('Connection reset');
    expect(stopped!.aborted).toBe(true);
  });

  it('accepts the same key again on a re-key without asking twice', async () => {
    const check = vi.fn(async () => ({ trusted: true as const }));
    const { client } = await startSession(check);
    await client.offerKey(KEY);
    await expect(client.offerKey(KEY)).resolves.toBe(true);
    await expect(client.offerKey(OTHER_KEY)).resolves.toBe(false);
    expect(check).toHaveBeenCalledOnce();
  });
});

describe('SshSession handshake time limit', () => {
  beforeEach(() => {
    instances.length = 0;
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('does not count the time the user takes to answer the host key question', async () => {
    let answer: (v: { trusted: true }) => void = () => {};
    const session = new SshSession({
      host: 'server.example',
      auth: { type: 'password', username: 'root', password: 'pw' },
      timeoutMs: 1_000,
      checkIdentity: () => new Promise((resolve) => { answer = resolve; }),
    });
    const connected = session.connect();
    connected.catch(() => {});
    await vi.advanceTimersByTimeAsync(0);
    const client = instances[0];
    expect(client.connectOpts?.readyTimeout).toBe(0);

    const verified = client.offerKey(KEY);
    await vi.advanceTimersByTimeAsync(5_000);
    expect(client.ended).toBe(false);
    answer({ trusted: true });
    await expect(verified).resolves.toBe(true);

    await vi.advanceTimersByTimeAsync(1_000);
    expect(client.ended).toBe(true);
    await expect(connected).rejects.toThrow('Timed out while waiting for handshake');
  });
});
