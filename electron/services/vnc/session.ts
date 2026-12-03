/**
 * VNC session lifecycle management.
 *
 * The main process holds each session's VNC connection (rfb2): it logs in, keeps the current
 * picture with or without a view, and the session ends when that connection ends. The window's
 * noVNC view is a second, shared viewer of the same screen through a WebSocket-to-TCP bridge.
 * Agent tools act on the main-process connection, so they need no view.
 */

import { BrowserWindow } from 'electron';
import { VncWsBridgeManager, type WsBridge } from './ws-bridge.js';
import { VncConnection } from './connection.js';
import type { VncConfig } from './login.js';
import * as input from './input.js';
import { SessionEnds, type EndsSessions, type SessionEndedListener } from '../session-ends.js';

export type { VncConfig } from './login.js';

export type VncSessionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'disconnecting';

export interface VncSessionInfo {
  id: string;
  state: VncSessionState;
  host: string;
  port: number;
  width: number;
  height: number;
  serverName: string;
}

export class VncSession {
  readonly id: string;
  private _config: VncConfig;
  private _state: VncSessionState = 'disconnected';
  private _connection: VncConnection | null = null;
  private _bridge: WsBridge | null = null;
  private _wsUrl: string | null = null;
  private readonly onEnded: () => void;

  /** onEnded: the server or the network ended the session's connection. */
  constructor(id: string, config: VncConfig, onEnded: () => void = () => {}) {
    this.id = id;
    this._config = config;
    this.onEnded = onEnded;
  }

  get state(): VncSessionState {
    return this._state;
  }

  get width(): number {
    return this._connection?.width ?? 0;
  }

  get height(): number {
    return this._connection?.height ?? 0;
  }

  get isConnected(): boolean {
    return this._state === 'connected';
  }

  get wsUrl(): string | null {
    return this._wsUrl;
  }

  get config(): VncConfig {
    return this._config;
  }

  /** The main-process connection; null until logged in. */
  get connection(): VncConnection | null {
    return this._connection;
  }

  /**
   * Logs in from the main process, then opens the bridge the window's viewer connects through.
   * Rejects with a plain message when the login fails.
   */
  async connect(bridgeManager: VncWsBridgeManager): Promise<{ wsUrl: string }> {
    if (this._state !== 'disconnected') {
      throw new Error(`Cannot connect: session is ${this._state}`);
    }

    this._state = 'connecting';

    try {
      this._connection = await VncConnection.open(this._config, (message) => this.serverEnded(message));
      this._bridge = await bridgeManager.create(this.id, this._config.host, this._config.port);
      this._wsUrl = this._bridge.wsUrl;
      this._state = 'connected';
      console.log(`[VNC] Session ${this.id} connected: ${this.width}x${this.height} ${this._connection.client.name}`);
      return { wsUrl: this._wsUrl };
    } catch (err) {
      void this._connection?.close();
      this._connection = null;
      this._state = 'disconnected';
      this._bridge = null;
      this._wsUrl = null;
      throw err;
    }
  }

  private serverEnded(message: string): void {
    this._state = 'disconnected';
    console.log(`[VNC] Session ${this.id} disconnected: ${message}`);

    for (const win of BrowserWindow.getAllWindows()) {
      if (!win.isDestroyed()) {
        win.webContents.send('vnc:status', {
          sessionId: this.id,
          status: 'disconnected',
          error: message,
        });
      }
    }
    this.onEnded();
  }

  /** Close the connection and tear down the bridge. */
  disconnect(bridgeManager: VncWsBridgeManager): void {
    this._state = 'disconnecting';
    bridgeManager.destroy(this.id);
    void this._connection?.close();
    this._bridge = null;
    this._wsUrl = null;
    this._state = 'disconnected';
  }

  getInfo(): VncSessionInfo {
    return {
      id: this.id,
      state: this._state,
      host: this._config.host,
      port: this._config.port,
      width: this.width,
      height: this.height,
      serverName: this._connection?.client.name ?? '',
    };
  }

  getDimensions(): { width: number; height: number } {
    return { width: this.width, height: this.height };
  }

  // ── Input, sent on the main-process connection (framebuffer pixels) ──

  private live(): VncConnection {
    if (!this.isConnected || !this._connection) throw new Error('VNC session not connected');
    return this._connection;
  }

  /** A pointer position on the screen, in whole framebuffer pixels. */
  private at(connection: VncConnection, x: number, y: number): input.Point {
    const clamp = (v: number, size: number) =>
      Math.min(Math.max(0, Math.round(Number.isFinite(v) ? v : 0)), Math.max(0, size - 1));
    return { x: clamp(x, connection.width), y: clamp(y, connection.height) };
  }

  click(x: number, y: number, button?: string, double = false): void {
    const c = this.live();
    const p = this.at(c, x, y);
    input.click(c.client, p.x, p.y, button, double);
  }

  mouseMove(x: number, y: number): void {
    const c = this.live();
    const p = this.at(c, x, y);
    input.move(c.client, p.x, p.y);
  }

  mouseScroll(x: number, y: number, delta: number, vertical = true): void {
    const c = this.live();
    const p = this.at(c, x, y);
    input.scroll(c.client, p.x, p.y, Number.isFinite(delta) ? delta : 0, vertical);
  }

  mouseDrag(from: input.Point, to: input.Point, button?: string): void {
    const c = this.live();
    input.drag(c.client, this.at(c, from.x, from.y), this.at(c, to.x, to.y), button);
  }

  type(text: string): void {
    input.typeText(this.live().client, text);
  }

  sendKey(key: string, modifiers: readonly string[] = [], action: input.KeyAction = 'press'): void {
    input.sendKey(this.live().client, key, modifiers, action);
  }
}

// ── Session Manager ───────────────────────────────────────────────────

export class VncSessionManager implements EndsSessions {
  private _sessions: Map<string, VncSession> = new Map();
  private readonly ends = new SessionEnds();
  private _bridgeManager = new VncWsBridgeManager();

  get bridgeManager(): VncWsBridgeManager {
    return this._bridgeManager;
  }

  get(id: string): VncSession | undefined {
    return this._sessions.get(id);
  }

  getOrThrow(id: string): VncSession {
    const session = this._sessions.get(id);
    if (!session) throw new Error(`VNC session not found: ${id}`);
    return session;
  }

  async create(id: string, config: VncConfig): Promise<VncSession> {
    if (this._sessions.has(id)) {
      throw new Error(`VNC session already exists: ${id}`);
    }
    const session: VncSession = new VncSession(id, config, () => this.ended(id, session));
    this._sessions.set(id, session);
    return session;
  }

  /** Hears every session that ends: the server or the connection goes away, or it is disconnected. */
  onSessionEnded(listener: SessionEndedListener): void {
    this.ends.on(listener);
  }

  /** A session the server ended stays held, so its tab can show why, until it is disconnected. */
  private ended(id: string, session: VncSession): void {
    if (this._sessions.get(id) === session) this.ends.report(id, session);
  }

  /** A session whose login fails is dropped, so its id can be opened again. */
  async connect(id: string): Promise<{ wsUrl: string }> {
    const session = this.getOrThrow(id);
    try {
      return await session.connect(this._bridgeManager);
    } catch (err) {
      if (this._sessions.get(id) === session) this._sessions.delete(id);
      throw err;
    }
  }

  disconnect(id: string): void {
    const session = this._sessions.get(id);
    if (session) {
      session.disconnect(this._bridgeManager);
      this.ended(id, session);
      this._sessions.delete(id);
    }
  }

  disconnectAll(): void {
    for (const [id] of this._sessions) {
      this.disconnect(id);
    }
    this._bridgeManager.destroyAll();
  }

  list(): VncSessionInfo[] {
    return Array.from(this._sessions.values()).map((s) => s.getInfo());
  }

}
