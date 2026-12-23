/**
 * VNC session lifecycle management.
 *
 * The main process holds each session's one VNC connection (rfb2): it logs in, keeps the current
 * picture with or without a view, and the session ends when that connection ends. The window's tab
 * draws the frames sent from here, and the user's keys, pointer and clipboard come back to the same
 * connection, as agent tools do. The login never goes to the window.
 */

import { BrowserWindow, clipboard } from 'electron';
import { VncConnection } from './connection.js';
import type { Area } from './frame-areas.js';
import { VncKeyboard, keyPlatform, type DomKey, type KeysymEvent } from './keyboard.js';
import { clipboardCall } from '../rdp/clipboard-files.js';
import type { VncConfig } from './login.js';
import * as input from './input.js';
import { followWindow, PictureDelivery, type ShowableWindow, type WindowEvents } from '../picture-delivery.js';
import { SessionEnds, type EndsSessions, type SessionEndedListener } from '../session-ends.js';

export type { VncConfig } from './login.js';

const CLOSED_WHILE_CONNECTING = 'The session was closed while it was connecting.';

export type VncSessionState =
  | 'disconnected'
  | 'connecting'
  | 'connected'
  | 'disconnecting';

/** The window a VNC session sends its frames to. */
export interface VncWindow extends ShowableWindow {
  isDestroyed(): boolean;
  webContents: { send(channel: string, ...args: unknown[]): void };
}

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
  private readonly onEnded: () => void;
  private readonly getWindow: () => VncWindow | null;
  private readonly keyboard = new VncKeyboard(keyPlatform(process.platform));
  /** The clipboard text last sent to or taken from the server, so neither side hears it back. */
  private lastClipboard: string | null = null;
  private clipboardQueue: Promise<void> = Promise.resolve();
  private readonly pictures = new PictureDelivery(() => this.liveWindow(), () => this.sendWholePicture());

  /** onEnded: the server or the network ended the session's connection. */
  constructor(id: string, config: VncConfig, getWindow: () => VncWindow | null = () => null, onEnded: () => void = () => {}) {
    this.id = id;
    this._config = config;
    this.getWindow = getWindow;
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

  /** The main-process connection; null until logged in. */
  get connection(): VncConnection | null {
    return this._connection;
  }

  /** Logs in from the main process; rejects with a plain message when the login fails. */
  async connect(): Promise<void> {
    if (this._state !== 'disconnected') {
      throw new Error(`Cannot connect: session is ${this._state}`);
    }

    this._state = 'connecting';

    try {
      const connection = await VncConnection.open(this._config, (message) => this.serverEnded(message));
      if (this._state !== 'connecting') {
        void connection.close();
        throw new Error(CLOSED_WHILE_CONNECTING);
      }
      this._connection = connection;
      this._connection.onScreenChange((areas) => this.pictures.change(() => this.sendAreas(areas)));
      this._connection.client.on('clipboard', (text) => this.serverClipboard(text));
      this._state = 'connected';
      console.log(`[VNC] Session ${this.id} connected: ${this.width}x${this.height} ${this._connection.client.name}`);
    } catch (err) {
      void this._connection?.close();
      this._connection = null;
      this._state = 'disconnected';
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

  disconnect(): void {
    this._state = 'disconnecting';
    void this._connection?.close();
    this._state = 'disconnected';
  }

  // ── Frames for the window's tab ──

  /** Read at every send: the window can open, close or be recreated while the session runs. */
  private liveWindow(): VncWindow | null {
    const win = this.getWindow();
    return win && !win.isDestroyed() ? win : null;
  }

  /** Whether the session's tab can be seen; one that comes into sight gets the whole current picture. */
  setOnScreen(onScreen: boolean): void {
    this.pictures.setTabOnScreen(onScreen);
  }

  /** The window shows again after it was in the tray or minimised. */
  windowShown(): void {
    this.pictures.windowShown();
  }

  /** For a session card, which shows the picture of a tab out of sight: true when a new one was sent. */
  sendMissedPicture(): boolean {
    return this.pictures.sendForCard();
  }

  private sendAreas(areas: readonly Area[]): void {
    const win = this.liveWindow();
    const connection = this._connection;
    if (!win || !connection) return;
    win.webContents.send('vnc:frame', {
      sessionId: this.id,
      // The screen size, so the tab sizes its canvas before drawing regions into it.
      width: connection.width,
      height: connection.height,
      regions: areas.map((area) => ({ ...area, data: connection.rgba(area) })),
    });
  }

  /** The whole current picture, for a tab whose canvas is empty; out of sight, only a session card brings it. */
  fillEmptyCanvas(): void {
    this.pictures.fillEmptyCanvas();
  }

  /** False when nothing was sent: no window is open, or the server has sent no picture yet. */
  private sendWholePicture(): boolean {
    const connection = this._connection;
    if (!connection || !connection.frame() || !this.liveWindow()) return false;
    this.sendAreas([{ x: 0, y: 0, width: connection.width, height: connection.height }]);
    return true;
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

  // ── The user's own input from the tab ──

  private sendKeysyms(events: readonly KeysymEvent[]): void {
    const { client } = this.live();
    for (const e of events) client.keyEvent(e.keysym, e.down);
  }

  keyDown(key: DomKey): void {
    this.live();
    this.sendKeysyms(this.keyboard.keyDown(key));
  }

  keyUp(key: DomKey): void {
    this.live();
    this.sendKeysyms(this.keyboard.keyUp(key));
  }

  /** Lets every key the user holds go, as when the tab loses focus. */
  releaseKeys(): void {
    const released = this.keyboard.releaseAll();
    if (released.length > 0 && this.isConnected) this.sendKeysyms(released);
  }

  /** The pointer at a framebuffer position, with the browser's `buttons` held. */
  pointer(x: number, y: number, browserButtons: number): void {
    const c = this.live();
    const p = this.at(c, x, y);
    c.client.pointerEvent(p.x, p.y, input.maskFromBrowserButtons(browserButtons));
  }

  // ── Clipboard both ways ──

  /** Sends this computer's clipboard text to the server, unless the server already has it. */
  syncClipboard(): Promise<void> {
    return this.queueClipboard(async () => {
      const text = await clipboardCall(async () => clipboard.readText());
      this.pushClipboard(text);
    });
  }

  /** Sends text the user pasted into the tab. */
  sendClipboard(text: string): Promise<void> {
    return this.queueClipboard(async () => this.pushClipboard(text));
  }

  private queueClipboard(op: () => Promise<void>): Promise<void> {
    this.live();
    this.clipboardQueue = this.clipboardQueue
      .then(op)
      .catch((err) => console.error(`[VNC] Session ${this.id} clipboard sync failed:`, err));
    return this.clipboardQueue;
  }

  private pushClipboard(text: string): void {
    if (!text || text === this.lastClipboard || !this.isConnected || !this._connection) return;
    this.lastClipboard = text;
    this._connection.client.updateClipboard(text);
  }

  private serverClipboard(text: string): void {
    if (text === this.lastClipboard) return;
    this.lastClipboard = text;
    void this.queueClipboard(() => clipboardCall(async () => clipboard.writeText(text)));
    this.liveWindow()?.webContents.send('vnc:clipboard', { sessionId: this.id });
  }
}

// ── Session Manager ───────────────────────────────────────────────────

export class VncSessionManager implements EndsSessions {
  private _sessions: Map<string, VncSession> = new Map();
  private readonly ends = new SessionEnds();

  constructor(private readonly getWindow: () => VncWindow | null = () => null) {}

  /** The main window opened: its tabs catch up whenever it shows again. */
  watchMainWindow(win: WindowEvents): void {
    followWindow(win, () => this._sessions.values());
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
    const session: VncSession = new VncSession(id, config, this.getWindow, () => this.ended(id, session));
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
  async connect(id: string): Promise<void> {
    const session = this.getOrThrow(id);
    try {
      await session.connect();
    } catch (err) {
      if (this._sessions.get(id) === session) this._sessions.delete(id);
      throw err;
    }
  }

  disconnect(id: string): void {
    const session = this._sessions.get(id);
    if (session) {
      session.disconnect();
      this.ended(id, session);
      this._sessions.delete(id);
    }
  }

  disconnectAll(): void {
    for (const [id] of this._sessions) {
      this.disconnect(id);
    }
  }

  list(): VncSessionInfo[] {
    return Array.from(this._sessions.values()).map((s) => s.getInfo());
  }

}
