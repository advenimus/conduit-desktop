/**
 * One VNC connection held by the main process with rfb2: it logs in, keeps a copy of the remote
 * screen whether or not a view is open, and reports when the server or the network ends it.
 */

import net from 'node:net';
import { Framebuffer, RfbClient, RfbError, type Update } from 'rfb2';
import { VNC_LOGIN_TIMEOUT_MS, vncCredentials, vncLoginOptions, type VncConfig } from './login.js';
import { vncErrorMessage, type VncErrorContext } from './login-error.js';
import { changedAreas, type Area } from './frame-areas.js';

export interface VncFrame {
  width: number;
  height: number;
  /** The whole screen, 4 bytes a pixel, alpha 255. */
  rgba: Buffer;
}

/** TCP keepalive after this long idle, so a network that drops without closing is noticed. */
const KEEPALIVE_DELAY_MS = 10_000;

/** A TCP socket to the server, connected, with keepalive on. */
function openSocket(config: VncConfig, timeoutMs: number): Promise<net.Socket> {
  return new Promise((resolve, reject) => {
    const socket = net.connect({ host: config.host, port: config.port });
    socket.setNoDelay(true);
    socket.setKeepAlive(true, KEEPALIVE_DELAY_MS);
    const timer = setTimeout(() => {
      socket.destroy();
      reject(new RfbError('TIMEOUT', 'the server did not accept the connection in time'));
    }, timeoutMs);
    socket.once('connect', () => {
      clearTimeout(timer);
      socket.off('error', failed);
      resolve(socket);
    });
    const failed = (err: Error) => {
      clearTimeout(timer);
      reject(new RfbError('CONNECTION_FAILED', err.message, { cause: err }));
    };
    socket.once('error', failed);
  });
}

function hasPixels(update: Update): boolean {
  return update.rects.some((rect) => rect.type === 'pixels' || rect.type === 'copy');
}

/** At most about 30 updates a second, so a busy screen does not keep the main process decoding. */
const MIN_UPDATE_INTERVAL_MS = 33;

const SERVER_CLOSED = 'The VNC server closed the connection.';

export class VncConnection {
  private framebuffer: Framebuffer | null = null;
  private hasPicture = false;
  private readonly pictureWaiters = new Set<() => void>();
  private opened = false;
  private closing = false;
  private lastError: RfbError | null = null;
  private lastRequest = 0;
  private pump: ReturnType<typeof setTimeout> | undefined;
  private readonly screenListeners = new Set<(areas: Area[]) => void>();

  private constructor(
    readonly client: RfbClient,
    private readonly context: VncErrorContext,
    private readonly onEnded: (message: string) => void,
  ) {
    client.once('connect', () => {
      // rfb2 asked for the first full update as it connected; the framebuffer starts at the agreed size.
      this.framebuffer = Framebuffer.attach(client);
      this.lastRequest = Date.now();
    });
    client.on('update', (update) => this.updated(update));
    client.on('error', (err) => {
      this.lastError = err;
    });
    client.on('warning', (warning) => console.warn(`[VNC] ${warning.message}`));
    client.on('close', () => this.closed());
  }

  /**
   * Connects and logs in; rejects with a plain message. Afterwards `onEnded` hears, once, that the
   * server or the network ended the connection; a close Conduit starts is not reported.
   */
  static async open(
    config: VncConfig,
    onEnded: (message: string) => void,
    { timeoutMs = VNC_LOGIN_TIMEOUT_MS }: { timeoutMs?: number } = {},
  ): Promise<VncConnection> {
    const deadline = Date.now() + timeoutMs;
    const context: VncErrorContext = { host: config.host, port: config.port };
    try {
      const socket = await openSocket(config, timeoutMs);
      const client = new RfbClient({
        ...vncLoginOptions(config),
        stream: socket,
        timeout: Math.max(1, deadline - Date.now()),
        credentials: ({ needs }) => {
          const { given, missing } = vncCredentials(config, needs);
          context.asked = needs;
          context.missing = missing;
          return given;
        },
      });
      const connection = new VncConnection(client, context, onEnded);
      await new Promise<void>((resolve, reject) => {
        client.once('connect', resolve);
        client.once('close', () => reject(connection.lastError ?? new RfbError('CONNECTION_CLOSED', 'closed while logging in')));
      });
      connection.opened = true;
      return connection;
    } catch (err) {
      throw new Error(vncErrorMessage(err, context));
    }
  }

  get width(): number {
    return this.client.width;
  }

  get height(): number {
    return this.client.height;
  }

  /** The current picture of the remote screen; null until the server has sent one. */
  frame(): VncFrame | null {
    if (!this.hasPicture || !this.framebuffer) return null;
    const { width, height } = this.framebuffer;
    return { width, height, rgba: this.framebuffer.toRgba(this.client.colorMap) };
  }

  /**
   * The area of the current picture as RGBA, 4 bytes a pixel, alpha 255. In memory of its own: a window
   * is sent all the memory under a buffer, and the library's small ones share Node's pool.
   */
  rgba(area: Area): Buffer {
    if (!this.framebuffer) return Buffer.alloc(0);
    const pixels = this.framebuffer.toRgba(this.client.colorMap, area);
    return pixels.length === pixels.buffer.byteLength ? pixels : Buffer.from(new Uint8Array(pixels).buffer);
  }

  /** Hears the areas of the screen each update changed, once there is a picture. */
  onScreenChange(listener: (areas: Area[]) => void): () => void {
    this.screenListeners.add(listener);
    return () => this.screenListeners.delete(listener);
  }

  /** The current picture, waiting up to `timeoutMs` for the first one; null when none came. */
  async picture(timeoutMs: number): Promise<VncFrame | null> {
    if (!this.hasPicture && this.client.connected) {
      await new Promise<void>((resolve) => {
        const done = () => {
          clearTimeout(timer);
          this.pictureWaiters.delete(done);
          resolve();
        };
        const timer = setTimeout(done, timeoutMs);
        this.pictureWaiters.add(done);
      });
    }
    return this.frame();
  }

  private wakePictureWaiters(): void {
    for (const done of [...this.pictureWaiters]) done();
  }

  /**
   * Each update leads to the next incremental request: some servers (TigerVNC) answer the first
   * full request with only the screen size and send pixels after an incremental one. One request is
   * scheduled at a time, so updates the server sends unasked cannot multiply the requests (each of
   * which lets the server draw the screen a few times more).
   */
  private updated(update: Update): void {
    if (hasPixels(update) && !this.hasPicture) {
      this.hasPicture = true;
      this.wakePictureWaiters();
    }
    if (this.hasPicture && this.framebuffer) {
      const areas = changedAreas(update, this.framebuffer.width, this.framebuffer.height);
      if (areas.length > 0) for (const listener of this.screenListeners) listener(areas);
    }
    if (this.pump !== undefined) return;
    const wait = Math.max(0, this.lastRequest + MIN_UPDATE_INTERVAL_MS - Date.now());
    this.pump = setTimeout(() => this.requestNext(), wait);
  }

  private requestNext(): void {
    this.pump = undefined;
    if (!this.client.connected) return;
    this.lastRequest = Date.now();
    this.client.requestUpdate(true);
  }

  private closed(): void {
    clearTimeout(this.pump);
    this.wakePictureWaiters();
    if (!this.opened || this.closing) return;
    this.onEnded(this.lastError ? vncErrorMessage(this.lastError, this.context) : SERVER_CLOSED);
  }

  async close(): Promise<void> {
    this.closing = true;
    clearTimeout(this.pump);
    await this.client.close();
  }
}
