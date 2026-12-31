/**
 * SSH client implementation via ssh2.
 *
 * Port of crates/conduit-ssh/src/client.rs and auth.rs
 */

import { Client, ClientChannel, type AlgorithmList, type KexAlgorithm } from 'ssh2';
import fs from 'node:fs';
import { EventEmitter } from 'node:events';
import { resolveHostname } from '../dns-resolver.js';
import { withLocalNetworkHint } from '../local-network.js';
import { refuseUnchecked, type IdentityCheck } from '../host-trust/host-trust.js';
import { sshHostKeyIdentity } from '../host-trust/server-identity.js';

// ── Config & Auth types ──────────────────────────────────────────────

export interface SshAuthPassword {
  type: 'password';
  username: string;
  password: string;
}

export interface SshAuthPublicKey {
  type: 'public_key';
  username: string;
  keyPath?: string;      // File path to key (e.g., ~/.ssh/id_rsa)
  keyContent?: string;   // Inline PEM key content from vault
  passphrase?: string;
}

export type SshAuth = SshAuthPassword | SshAuthPublicKey;

export interface SshConfig {
  host: string;
  port?: number;        // default 22
  cols?: number;        // default 80
  rows?: number;        // default 24
  auth: SshAuth;
  timeoutMs?: number;   // default 30 000
  keepaliveMs?: number; // default 60 000
  /** Decides whether the server's host key is trusted; without one, every server is refused. */
  checkIdentity?: IdentityCheck;
}

const FIXED_GROUPS_FIRST: KexAlgorithm[] = [
  'diffie-hellman-group16-sha512',
  'diffie-hellman-group18-sha512',
  'diffie-hellman-group17-sha512',
  'diffie-hellman-group15-sha512',
];
const GROUP_EXCHANGE: KexAlgorithm = 'diffie-hellman-group-exchange-sha256';
const GROUP14: KexAlgorithm = 'diffie-hellman-group14-sha256';

/**
 * ssh2's key exchanges, curves first, then the finite-field ones strongest first as OpenSSH orders
 * them (4096 bits ahead of 8192: ample, and cheaper). Group exchange follows the fixed groups of
 * 3072 bits and more, because a group the server picks has to be proven a safe prime first
 * (seconds for 8192 bits, off the main thread); it stays ahead of the 2048-bit group14, since it
 * asks for at least 2048 bits and a size matched to the cipher.
 */
export const SSH_KEX_ORDER: AlgorithmList<KexAlgorithm> = {
  remove: [...FIXED_GROUPS_FIRST, GROUP_EXCHANGE, GROUP14],
  append: [...FIXED_GROUPS_FIRST, GROUP_EXCHANGE, GROUP14],
  prepend: [],
};

// ── SshSession ───────────────────────────────────────────────────────

/**
 * Represents a connected SSH session with an interactive shell.
 *
 * Events:
 *  - 'data'  (data: Buffer)   — data received from the remote shell
 *  - 'close' (exitCode: number | null) — session closed, reported once
 *  - 'error' (err: Error)     — non-fatal error
 */
export class SshSession extends EventEmitter {
  private client: Client;
  private channel: ClientChannel | null = null;
  private _connected = false;
  /** The host key this connection trusted; a re-key must show the same one. */
  private trustedFingerprint: string | null = null;
  /** The shell's exit status; stays null when a signal killed it or the connection dropped first. */
  private exitCode: number | null = null;
  private closeReported = false;

  constructor(private config: SshConfig) {
    super();
    this.client = new Client();

    // Prevent uncaught EventEmitter errors from crashing the process.
    // Consumers should attach their own 'error' listener for logging.
    this.on('error', () => {});
  }

  /** Establish the SSH connection, authenticate, request PTY + shell. */
  async connect(): Promise<void> {
    const cfg = this.config;
    const port = cfg.port ?? 22;
    const timeoutMs = cfg.timeoutMs ?? 30_000;
    const keepaliveMs = cfg.keepaliveMs ?? 60_000;

    const resolvedHost = await resolveHostname(cfg.host);

    return new Promise<void>((resolve, reject) => {
      // Ends the host key question when the attempt ends; the handshake time limit leaves out the user's answer.
      const attempt = new AbortController();
      let refusal: string | null = null;
      let timer: ReturnType<typeof setTimeout> | null = null;
      const stopTimer = () => {
        if (timer) clearTimeout(timer);
        timer = null;
      };
      const startTimer = () => {
        stopTimer();
        if (timeoutMs <= 0 || attempt.signal.aborted) return;
        timer = setTimeout(() => {
          onError(Object.assign(new Error('Timed out while waiting for handshake'), { level: 'client-timeout' }));
          this.client.end();
        }, timeoutMs);
      };

      const onReady = () => {
        cleanup();
        this.openShell().then(resolve).catch(reject);
      };

      const onError = (err: Error) => {
        cleanup();
        if (refusal) {
          reject(new Error(refusal));
          return;
        }
        withLocalNetworkHint(err, resolvedHost)
          .then(reject)
          .catch(() => reject(err));
      };

      const cleanup = () => {
        stopTimer();
        attempt.abort();
        this.client.removeListener('ready', onReady);
        this.client.removeListener('error', onError);
      };

      this.client.once('ready', onReady);
      this.client.once('error', onError);

      // Listen for close after connection
      this.client.on('close', () => this.reportClose());

      this.client.on('error', (err) => {
        this.emit('error', err);
      });

      const connectOpts: Record<string, unknown> = {
        host: resolvedHost,
        port,
        readyTimeout: 0,
        keepaliveInterval: keepaliveMs,
        algorithms: { kex: SSH_KEX_ORDER },
        hostVerifier: (key: Buffer, verify: (trusted: boolean) => void) => {
          this.verifyHostKey(cfg.checkIdentity ?? refuseUnchecked, port, key, attempt.signal, {
            asking: stopTimer,
            answered: (message) => {
              refusal = message;
              if (message === null) startTimer();
            },
          }).then(verify);
        },
      };

      if (cfg.auth.type === 'password') {
        connectOpts.username = cfg.auth.username;
        connectOpts.password = cfg.auth.password;
        // Some SSH servers (notably VMware ESXi, and many network/appliance
        // SSH daemons) only advertise `keyboard-interactive` and do NOT offer
        // the plain `password` auth method. The OpenSSH CLI transparently
        // satisfies the password prompt over keyboard-interactive, which is
        // why `ssh user@host` works while ssh2 reports "All configured
        // authentication methods failed". ssh2 only attempts
        // keyboard-interactive when `tryKeyboard` is set, so enable it and
        // answer the prompts with the same password below.
        connectOpts.tryKeyboard = true;

        const password = cfg.auth.password;
        this.client.on(
          'keyboard-interactive',
          (_name, _instructions, _lang, prompts, finish) => {
            // Reply with the password for every prompt the server sends.
            // ESXi sends a single hidden "Password:" prompt; mapping over
            // `prompts` also handles servers that issue more than one.
            finish(prompts.map(() => password));
          },
        );
      } else {
        connectOpts.username = cfg.auth.username;
        if (cfg.auth.keyContent) {
          // Normalize CRLF→LF — Windows clipboard may inject \r\n
          connectOpts.privateKey = cfg.auth.keyContent.replace(/\r\n/g, '\n');
        } else if (cfg.auth.keyPath) {
          connectOpts.privateKey = fs.readFileSync(cfg.auth.keyPath);
        }
        if (cfg.auth.passphrase) {
          connectOpts.passphrase = cfg.auth.passphrase;
        }
      }

      startTimer();
      this.client.connect(connectOpts as Parameters<Client['connect']>[0]);
    });
  }

  /** True to go on with the handshake. A re-key must show the key the connection already trusted. */
  private async verifyHostKey(
    check: IdentityCheck,
    port: number,
    key: Buffer,
    stopped: AbortSignal,
    on: { asking(): void; answered(refusal: string | null): void },
  ): Promise<boolean> {
    const identity = sshHostKeyIdentity(this.config.host, port, key);
    if (this.trustedFingerprint !== null) return identity.fingerprint === this.trustedFingerprint;
    on.asking();
    let refusal: string | null;
    try {
      const verdict = await check(identity, stopped);
      refusal = verdict.trusted ? null : verdict.message;
    } catch (e) {
      console.error('[ssh] Host key check failed:', e);
      refusal = `Conduit could not check the host key of ${this.config.host}:${port}, so it did not connect.`;
    }
    if (refusal === null) this.trustedFingerprint = identity.fingerprint;
    on.answered(refusal);
    return refusal === null;
  }

  /** Request a PTY + interactive shell on the SSH channel. */
  private openShell(): Promise<void> {
    const cols = this.config.cols ?? 80;
    const rows = this.config.rows ?? 24;

    return new Promise((resolve, reject) => {
      this.client.shell(
        { term: 'xterm-256color', cols, rows },
        (err, channel) => {
          if (err) return reject(err);

          this.channel = channel;
          this._connected = true;

          channel.on('data', (data: Buffer) => {
            this.emit('data', data);
          });

          channel.stderr.on('data', (data: Buffer) => {
            this.emit('data', data);
          });

          channel.on('exit', (code: number | null) => {
            this.exitCode = code;
          });

          channel.on('close', () => {
            this.reportClose();
            this.client.end();
          });

          resolve();
        },
      );
    });
  }

  /** The connection can close before its channel does, so whichever comes first reports, once. */
  private reportClose(): void {
    this._connected = false;
    this.channel = null;
    if (this.closeReported) return;
    this.closeReported = true;
    this.emit('close', this.exitCode);
  }

  /** Write data to the remote shell. */
  write(data: Buffer | Uint8Array): void {
    if (!this.channel) throw new Error('SSH channel not open');
    this.channel.write(data);
  }

  /** Resize the remote PTY. */
  resize(cols: number, rows: number): void {
    if (this.channel) {
      this.channel.setWindow(rows, cols, rows * 16, cols * 8);
    }
  }

  /** Close the SSH session. */
  close(): void {
    if (this.channel) {
      this.channel.close();
      this.channel = null;
    }
    this._connected = false;
    this.client.end();
  }

  get connected(): boolean {
    return this._connected;
  }
}
