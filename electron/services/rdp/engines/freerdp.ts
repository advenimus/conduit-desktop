/**
 * FreeRDP engine — manages the conduit-freerdp helper subprocess.
 *
 * Communicates via:
 *   stdin:  JSON-newline commands (connect, mouse, keyboard, disconnect)
 *   stdout: Binary-framed messages (connected, bitmap_update, disconnected, error)
 *   stderr: Log messages (forwarded to console)
 *
 * Binary protocol (stdout):
 *   Header: [type:u32-LE][length:u32-LE]
 *   Types:
 *     0x01 CONNECTED    → JSON {"width":N,"height":N}
 *     0x02 BITMAP_UPDATE → [x:u16-LE][y:u16-LE][w:u16-LE][h:u16-LE][rgba_data...]
 *     0x03 DISCONNECTED → JSON {"error":null|"..."}
 *     0x04 RESIZED      → JSON {"width":N,"height":N}
 *     0x0E CERT_VERIFY  → JSON {"id":N,"host","port","hop","changed","pem",...}; answered with
 *                         {"type":"cert_response","id":N,"accept":bool} on stdin
 *     0xFF ERROR        → JSON {"message":"...","code"?:N,"phase"?:"gateway"|"target"}
 */

import { spawn, type ChildProcess } from 'node:child_process';
import { dirname, join } from 'node:path';
import { existsSync } from 'node:fs';
import { resolveHostname } from '../../dns-resolver.js';
import type {
  RdpEngine,
  RdpEngineConfig,
  RdpBitmapUpdate,
  DesktopDimensions,
  OnBitmapCallback,
  OnCloseCallback,
  OnResizeCallback,
  OnClipboardCallback,
  OnClipboardFilesCallback,
  OnClipboardFileDoneCallback,
  OnClipboardFileErrorCallback,
  OnClipboardFileProgressCallback,
  OnCursorCallback,
  OnCursorNullCallback,
  OnCursorDefaultCallback,
} from '../engine.js';
import { getFreeRdpBinaryPath } from './factory.js';
import { HelperMessageReader } from './helper-message-reader.js';
import { buildHelperConnectConfig, parseHelperError, parseHelperJson } from './helper-protocol.js';
import { formatRdpConnectError } from '../connect-error.js';
import { answerHelperCertificate } from './cert-answer.js';
import { getDataDir } from '../../env-config.js';
import type { IdentityCheck } from '../../host-trust/host-trust.js';

/* Binary protocol message types */
const MSG_CONNECTED = 0x01;
const MSG_BITMAP_UPDATE = 0x02;
const MSG_DISCONNECTED = 0x03;
const MSG_RESIZED = 0x04;
const MSG_CLIPBOARD_TEXT = 0x05;
const MSG_CLIPBOARD_FILE_LIST = 0x06;
const MSG_CLIPBOARD_FILE_DONE = 0x07;
const MSG_CLIPBOARD_FILE_ERROR = 0x08;
const MSG_CLIPBOARD_FILE_PROGRESS = 0x09;
const MSG_CLIPBOARD_NATIVE = 0x0A;
const MSG_CURSOR_SET = 0x0B;
const MSG_CURSOR_NULL = 0x0C;
const MSG_CURSOR_DEFAULT = 0x0D;
const MSG_CERT_VERIFY = 0x0E;
const MSG_ERROR = 0xFF;

export class FreeRdpEngine implements RdpEngine {
  readonly engineType = 'freerdp' as const;

  private process: ChildProcess | null = null;
  private _connected = false;
  private _nativeClipboardActive = false;
  private dimensions: DesktopDimensions = { width: 0, height: 0 };

  /* Callbacks set during connect() */
  private onBitmap: OnBitmapCallback | null = null;
  private onClose: OnCloseCallback | null = null;
  private onResize: OnResizeCallback | null = null;
  private onClipboard: OnClipboardCallback | null = null;
  private onClipboardFiles: OnClipboardFilesCallback | null = null;
  private onClipboardFileDone: OnClipboardFileDoneCallback | null = null;
  private onClipboardFileError: OnClipboardFileErrorCallback | null = null;
  private onClipboardFileProgress: OnClipboardFileProgressCallback | null = null;
  private onCursor: OnCursorCallback | null = null;
  private onCursorNull: OnCursorNullCallback | null = null;
  private onCursorDefault: OnCursorDefaultCallback | null = null;

  private readonly messages = new HelperMessageReader(
    (type, payload) => this.handleMessage(type, payload),
    (type, length) => this.endUnreadable(type, length),
  );

  /* Connect promise resolution */
  private connectResolve: ((dims: DesktopDimensions) => void) | null = null;
  private connectReject: ((err: Error) => void) | null = null;

  private checkIdentity: IdentityCheck | undefined;
  /** Ends an open certificate question when the connection closes. */
  private certAbort = new AbortController();
  /** Why the last certificate was not trusted; replaces the helper's TLS error. */
  private certRefusal: string | null = null;

  get connected(): boolean {
    return this._connected;
  }

  get nativeClipboardActive(): boolean {
    return this._nativeClipboardActive;
  }

  async connect(
    config: RdpEngineConfig,
    onBitmap: OnBitmapCallback,
    onClose: OnCloseCallback,
    onResize?: OnResizeCallback,
    onClipboard?: OnClipboardCallback,
    onClipboardFiles?: OnClipboardFilesCallback,
    onClipboardFileDone?: OnClipboardFileDoneCallback,
    onClipboardFileError?: OnClipboardFileErrorCallback,
    onClipboardFileProgress?: OnClipboardFileProgressCallback,
    onCursor?: OnCursorCallback,
    onCursorNull?: OnCursorNullCallback,
    onCursorDefault?: OnCursorDefaultCallback,
  ): Promise<DesktopDimensions> {
    this.onBitmap = onBitmap;
    this.onClose = onClose;
    this.onResize = onResize ?? null;
    this.onClipboard = onClipboard ?? null;
    this.onClipboardFiles = onClipboardFiles ?? null;
    this.onClipboardFileDone = onClipboardFileDone ?? null;
    this.onClipboardFileError = onClipboardFileError ?? null;
    this.onClipboardFileProgress = onClipboardFileProgress ?? null;
    this.onCursor = onCursor ?? null;
    this.onCursorNull = onCursorNull ?? null;
    this.onCursorDefault = onCursorDefault ?? null;
    this.checkIdentity = config.checkIdentity;
    this.certAbort = new AbortController();
    this.certRefusal = null;

    const binaryPath = getFreeRdpBinaryPath();
    const binaryDir = dirname(binaryPath);
    const osslModulesDir = join(binaryDir, 'ossl-modules');
    console.log(`[FreeRDP] Spawning helper: ${binaryPath}`);
    console.log(`[FreeRDP] OPENSSL_MODULES=${osslModulesDir} (exists: ${existsSync(osslModulesDir)})`);

    this.process = spawn(binaryPath, [], {
      stdio: ['pipe', 'pipe', 'pipe'],
      env: {
        ...process.env,
        OPENSSL_MODULES: join(binaryDir, 'ossl-modules'),
      },
    });

    /* Forward stderr to console (FreeRDP errors only — WLog set to ERROR level) */
    this.process.stderr?.on('data', (data: Buffer) => {
      const msg = data.toString().trim();
      if (msg) {
        for (const line of msg.split('\n')) {
          const trimmed = line.trim();
          if (!trimmed) continue;
          /* Filter noisy FreeRDP internal warnings */
          if (trimmed.includes('pthread_setschedprio') ||
              trimmed.includes('check_open_close_receive')) continue;
          console.log(`[FreeRDP] ${trimmed}`);
        }
      }
    });

    /* Parse binary protocol from stdout */
    this.process.stdout?.on('data', (data: Buffer) => {
      this.messages.read(data);
    });

    /* Handle process exit */
    this.process.on('exit', (code, signal) => {
      console.log(`[FreeRDP] Process exited: code=${code}, signal=${signal}`);
      this._connected = false;
      this.process = null;
      this.certAbort.abort();

      if (this.connectReject) {
        this.connectReject(new Error(`FreeRDP process exited unexpectedly (code=${code})`));
        this.connectResolve = null;
        this.connectReject = null;
      }

      this.reportClose(code !== 0 ? `Process exited with code ${code}` : null);
    });

    this.process.on('error', (err) => {
      console.error(`[FreeRDP] Process error:`, err);
      if (this.connectReject) {
        this.connectReject(err);
        this.connectResolve = null;
        this.connectReject = null;
      }
    });

    /* Pre-resolve hostname for diagnostics. We pass the original hostname
     * to FreeRDP (not the resolved IP) so TLS certificate CN matching works.
     * FreeRDP's own getaddrinfo() works now that we call WSAStartup() early.
     * Behind a gateway the target is often an internal name only the gateway resolves. */
    const helperConfig = buildHelperConnectConfig(config, join(getDataDir(), 'freerdp'));
    if (!config.gateway) {
      await resolveHostname(helperConfig.host); // diagnostic logging only
    }

    /* Send connect command */
    return new Promise<DesktopDimensions>((resolve, reject) => {
      this.connectResolve = resolve;
      this.connectReject = reject;

      const connectCmd = JSON.stringify({ type: 'connect', config: helperConfig });

      this.sendCommand(connectCmd);
    });
  }

  mouseMove(x: number, y: number): void {
    this.sendCommand(JSON.stringify({ type: 'mouse_move', x, y }));
  }

  mouseButtonDown(x: number, y: number, button: number): void {
    this.sendCommand(JSON.stringify({ type: 'mouse_button_down', x, y, button }));
  }

  mouseButtonUp(x: number, y: number, button: number): void {
    this.sendCommand(JSON.stringify({ type: 'mouse_button_up', x, y, button }));
  }

  mouseScroll(x: number, y: number, delta: number, vertical: boolean): void {
    this.sendCommand(JSON.stringify({ type: 'mouse_scroll', x, y, delta, vertical }));
  }

  keyDown(scancode: number, extended: boolean): void {
    this.sendCommand(JSON.stringify({ type: 'key_down', scancode, extended }));
  }

  keyUp(scancode: number, extended: boolean): void {
    this.sendCommand(JSON.stringify({ type: 'key_up', scancode, extended }));
  }

  async getFrame(): Promise<Buffer> {
    // FreeRDP streams frames via callbacks, not on-demand
    return Buffer.alloc(0);
  }

  async getDimensions(): Promise<DesktopDimensions> {
    return this.dimensions;
  }

  sendClipboard(text: string): void {
    this.sendCommand(JSON.stringify({ type: 'clipboard_set', text }));
  }

  sendClipboardFiles(files: { path: string; name: string; size: number; isDirectory: boolean }[]): void {
    this.sendCommand(JSON.stringify({ type: 'clipboard_set_files', files }));
  }

  requestClipboardFiles(tempDir: string): void {
    this.sendCommand(JSON.stringify({ type: 'clipboard_request_files', tempDir }));
  }

  async resize(width: number, height: number, desktopScaleFactor?: number, deviceScaleFactor?: number): Promise<void> {
    this.sendCommand(JSON.stringify({
      type: 'resize',
      width,
      height,
      desktopScaleFactor: desktopScaleFactor ?? 100,
      deviceScaleFactor: deviceScaleFactor ?? 100,
    }));
  }

  async close(): Promise<void> {
    this.certAbort.abort();
    if (this.process) {
      this.sendCommand(JSON.stringify({ type: 'disconnect' }));

      await new Promise<void>((resolve) => {
        const timeout = setTimeout(() => {
          this.stopHelper();
          resolve();
        }, 3000);

        if (this.process) {
          this.process.on('exit', () => {
            clearTimeout(timeout);
            resolve();
          });
        } else {
          clearTimeout(timeout);
          resolve();
        }
      });

      this.process = null;
    }
    this._connected = false;
  }

  /* ── Private methods ──────────────────────────────────────────────── */

  private sendCommand(json: string): void {
    if (this.process?.stdin?.writable) {
      this.process.stdin.write(json + '\n');
    }
  }

  /** SIGKILL, as on SIGTERM the helper only makes a note and goes on waiting for its next command. */
  private stopHelper(): void {
    this.process?.kill('SIGKILL');
  }

  /** The session hears once why it ended, from the first who knows; the helper's exit comes after that. */
  private reportClose(error: string | null): void {
    const onClose = this.onClose;
    this.onClose = null;
    onClose?.(error);
  }

  /** Ends the connecting, if it still goes on, and with it the helper. */
  private failConnect(reason: Error): void {
    if (!this.connectReject) return;
    this.connectReject(reason);
    this.connectResolve = null;
    this.connectReject = null;
    this.onClose = null;
    this.stopHelper();
  }

  /** A malformed helper frame is logged, never thrown out of the stdout handler. */
  private handleMessage(type: number, payload: Buffer): void {
    try {
      this.dispatchMessage(type, payload);
    } catch (e) {
      console.error(`[FreeRDP] Could not handle message 0x${type.toString(16)}:`, e);
      if (type === MSG_CONNECTED) this.failConnect(new Error('The RDP helper sent an unreadable connect reply.'));
    }
  }

  private endUnreadable(type: number, length: number): void {
    console.error(`[FreeRDP] Message 0x${type.toString(16)} of ${length} bytes is longer than the helper ever sends; stopping it`);
    const reason = 'The remote desktop helper sent something Conduit could not read.';
    this.failConnect(new Error(reason));
    this.reportClose(reason);
    this._connected = false;
    this.stopHelper();
  }

  private dispatchMessage(type: number, payload: Buffer): void {
    switch (type) {
      case MSG_CONNECTED: {
        const json = JSON.parse(payload.toString());
        this.dimensions = { width: json.width, height: json.height };
        this._connected = true;
        console.log(`[FreeRDP] Connected: ${json.width}x${json.height}`);

        if (this.connectResolve) {
          this.connectResolve(this.dimensions);
          this.connectResolve = null;
          this.connectReject = null;
        }
        break;
      }

      case MSG_BITMAP_UPDATE: {
        if (payload.length < 8) break;

        const x = payload.readUInt16LE(0);
        const y = payload.readUInt16LE(2);
        const w = payload.readUInt16LE(4);
        const h = payload.readUInt16LE(6);

        const update: RdpBitmapUpdate = {
          x, y, width: w, height: h,
          data: payload.subarray(8),
        };

        if (this.onBitmap) {
          this.onBitmap(update);
        }
        break;
      }

      case MSG_DISCONNECTED: {
        const json = parseHelperJson(payload);
        this._connected = false;

        const error = json ? json.error : payload.toString().trim();
        this.reportClose(typeof error === 'string' && error ? error : null);

        // The event loop has exited but command_loop is still alive
        this.stopHelper();
        break;
      }

      case MSG_RESIZED: {
        const json = JSON.parse(payload.toString());
        this.dimensions = { width: json.width, height: json.height };

        if (this.onResize) {
          this.onResize(this.dimensions);
        }
        break;
      }

      case MSG_CLIPBOARD_TEXT: {
        const text = payload.toString('utf-8');
        console.log(`[FreeRDP] Clipboard text received: ${text.length} chars`);
        if (this.onClipboard) {
          this.onClipboard(text);
        }
        break;
      }

      case MSG_CLIPBOARD_FILE_LIST: {
        try {
          const json = JSON.parse(payload.toString());
          console.log(`[FreeRDP] Clipboard file list: ${json.files?.length ?? 0} files`);
          if (this.onClipboardFiles && json.files) {
            this.onClipboardFiles(json.files);
          }
        } catch (e) {
          console.error(`[FreeRDP] Failed to parse clipboard file list:`, e);
        }
        break;
      }

      case MSG_CLIPBOARD_FILE_DONE: {
        try {
          const json = JSON.parse(payload.toString());
          console.log(`[FreeRDP] Clipboard file done: ${json.name} (${json.size} bytes)`);
          if (this.onClipboardFileDone) {
            this.onClipboardFileDone(json);
          }
        } catch (e) {
          console.error(`[FreeRDP] Failed to parse clipboard file done:`, e);
        }
        break;
      }

      case MSG_CLIPBOARD_FILE_ERROR: {
        try {
          const json = JSON.parse(payload.toString());
          console.error(`[FreeRDP] Clipboard file error: file ${json.fileIndex}: ${json.error}`);
          if (this.onClipboardFileError) {
            this.onClipboardFileError(json.fileIndex, json.error);
          }
        } catch (e) {
          console.error(`[FreeRDP] Failed to parse clipboard file error:`, e);
        }
        break;
      }

      case MSG_CLIPBOARD_FILE_PROGRESS: {
        try {
          const json = JSON.parse(payload.toString());
          if (this.onClipboardFileProgress) {
            this.onClipboardFileProgress(json);
          }
        } catch (e) {
          console.error(`[FreeRDP] Failed to parse clipboard file progress:`, e);
        }
        break;
      }

      case MSG_CLIPBOARD_NATIVE: {
        this._nativeClipboardActive = true;
        console.log(`[FreeRDP] Native clipboard active — Electron clipboard polling disabled`);
        break;
      }

      case MSG_CURSOR_SET: {
        if (payload.length < 8) break;

        const hotspotX = payload.readUInt16LE(0);
        const hotspotY = payload.readUInt16LE(2);
        const cw = payload.readUInt16LE(4);
        const ch = payload.readUInt16LE(6);
        const expectedBytes = cw * ch * 4;
        if (payload.length < 8 + expectedBytes) break; // malformed frame

        if (this.onCursor) {
          this.onCursor({
            hotspotX,
            hotspotY,
            width: cw,
            height: ch,
            data: payload.subarray(8, 8 + expectedBytes),
          });
        }
        break;
      }

      case MSG_CURSOR_NULL: {
        if (this.onCursorNull) {
          this.onCursorNull();
        }
        break;
      }

      case MSG_CURSOR_DEFAULT: {
        if (this.onCursorDefault) {
          this.onCursorDefault();
        }
        break;
      }

      case MSG_CERT_VERIFY: {
        void this.answerCertificate(payload);
        break;
      }

      case MSG_ERROR: {
        const info = parseHelperError(payload);
        const message = formatRdpConnectError(this.certRefusal ? { message: this.certRefusal, notTrusted: true } : info);
        console.error(`[FreeRDP] Error: ${message}`);
        this.failConnect(new Error(message));
        break;
      }

      default:
        console.warn(`[FreeRDP] Unknown message type: 0x${type.toString(16)}`);
    }
  }

  /** The helper waits on stdin until it gets an answer, so every request with an id gets one. */
  private async answerCertificate(payload: Buffer): Promise<void> {
    const answer = await answerHelperCertificate(payload, this.checkIdentity, this.certAbort.signal);
    this.certRefusal = answer.refusal;
    if (answer.id === null) {
      console.error('[FreeRDP] Certificate question without an id; stopping the helper');
      this.stopHelper();
      return;
    }
    console.log(`[FreeRDP] Certificate question ${answer.id}: ${answer.accept ? 'trusted' : 'not trusted'}`);
    this.sendCommand(JSON.stringify({ type: 'cert_response', id: answer.id, accept: answer.accept }));
  }
}
