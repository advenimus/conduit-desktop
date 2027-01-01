/**
 * RDP IPC handlers for Electron main process.
 *
 * Registers handlers for: rdp_connect, rdp_disconnect, rdp_screenshot,
 * rdp_click, rdp_type, rdp_send_key, rdp_mouse_move, rdp_mouse_drag,
 * rdp_get_dimensions, rdp_mouse_down, rdp_mouse_up, rdp_mouse_scroll,
 * rdp_key_down, rdp_key_up.
 */

import { ipcMain } from 'electron';
import type { RdpEngineConfig, SharedFolder } from '../services/rdp/engine.js';
import { AppState } from '../services/state.js';
import { handleUserInput } from './user-input.js';
import type { ImageFormat } from '../services/rdp/framebuffer.js';
import { isFreeRdpAvailable, ensureFreeRdpReady } from '../services/rdp/engines/factory.js';
import { GatewayConfigError } from '../services/rdp/gateway-config.js';
import { connectGateway, describeGateway, parseGatewayIdArg } from '../services/rdp/gateway-connect.js';
import { rdpLog } from '../services/rdp/rdp-log.js';
import { openingManualSession, registerManualSession, VAULT_NOT_NAMED_MESSAGE, type ManualOpening } from './manual-session.js';
import { refuseIfLocked } from '../services/vault-lock-scope.js';
import { openingAddress, openingLogin, type SessionLogin } from '../services/session-login.js';
import type { ConduitVault } from '../services/vault/vault.js';

/** An RDP login: a stored login with no username or domain takes the entry's own. */
function rdpLogin(opening: ManualOpening<ConduitVault>, login: SessionLogin): { username: string; password: string; domain?: string } {
  const entryId = opening.origin.entryId;
  const entry = opening.vault && entryId ? opening.vault.getEntryMeta(entryId) : null;
  const domain = login.domain ?? entry?.domain ?? undefined;
  return {
    username: login.username ?? entry?.username ?? '',
    password: login.password ?? '',
    ...(domain ? { domain } : {}),
  };
}

function gatewayErrorForUser(e: unknown): unknown {
  rdpLog(`[RDP] Gateway setup failed: ${e instanceof Error ? e.message : String(e)}`);
  // A plain Error so the renderer shows the message without the class-name prefix.
  return e instanceof GatewayConfigError ? new Error(e.message) : e;
}

export function registerRdpHandlers(): void {
  const rdpManager = AppState.getInstance().rdpManager;

  // ── rdp_connect ──────────────────────────────────────────────────────

  ipcMain.handle('rdp_connect', async (_e, args: {
    sessionId: string;
    /** Only for a quick connect; an entry's address is read from its vault. */
    host?: string;
    hostname?: string;
    port?: number;
    /** Only for a quick connect; an entry's login is read from its vault. */
    username?: string;
    password?: string;
    domain?: string;
    /** A stored login the user picked for the entry, in the same vault. */
    credentialId?: string | null;
    width?: number;
    height?: number;
    enableNla?: boolean;
    skipCertVerification?: boolean;
    sharedFolders?: SharedFolder[];
    colorDepth?: 32 | 24 | 16 | 15;
    performanceMode?: 'best' | 'balanced' | 'fast';
    enableBitmapCache?: boolean;
    enableServerPointer?: boolean;
    frameRate?: 30 | 60;
    desktopScaleFactor?: number;
    deviceScaleFactor?: number;
    enableClipboard?: boolean;
    gatewayId?: string | null;
    /** The open vault the entry and its gateway are in; absent for a quick connect. */
    vaultId?: string | null;
    /** The entry the user opened; absent for a quick connect. */
    entryId?: string | null;
  }) => {
    const state = AppState.getInstance();
    // Only the gateway's id crosses IPC; its address and login are read from the named vault here.
    let gatewayId: string | undefined;
    try {
      gatewayId = parseGatewayIdArg(args.gatewayId);
    } catch (e) {
      throw gatewayErrorForUser(e);
    }
    const opening = openingManualSession<ConduitVault>(state, { vaultId: args.vaultId, entryId: args.entryId, uses: [args.credentialId] });
    if (gatewayId && !opening.vault) throw new Error(VAULT_NOT_NAMED_MESSAGE);
    const login = rdpLogin(opening, openingLogin(state, opening, args.credentialId, {
      username: args.username,
      password: args.password,
      domain: args.domain,
    }));
    const { host, port } = openingAddress(opening, args, 3389);
    let gateway: RdpEngineConfig['gateway'];
    try {
      gateway = gatewayId && opening.vault
        ? connectGateway(gatewayId, login, opening.vault)
        : undefined;
    } catch (e) {
      throw gatewayErrorForUser(e);
    }

    const config: RdpEngineConfig = {
      host,
      hostname: args.hostname,
      port,
      ...login,
      width: args.width ?? 1920,
      height: args.height ?? 1080,
      enableNla: args.enableNla ?? true,
      skipCertVerification: args.skipCertVerification ?? false,
      sharedFolders: args.sharedFolders,
      colorDepth: args.colorDepth,
      performanceMode: args.performanceMode,
      enableBitmapCache: args.enableBitmapCache,
      enableServerPointer: args.enableServerPointer,
      frameRate: args.frameRate,
      desktopScaleFactor: args.desktopScaleFactor,
      deviceScaleFactor: args.deviceScaleFactor,
      enableClipboard: args.enableClipboard,
      gateway,
      checkIdentity: state.hostTrust.forUser(opening.entryName),
    };

    rdpLog(`[RDP] rdp_connect called. sharedFolders=${JSON.stringify(config.sharedFolders)}`);
    rdpLog(`[RDP] Full config: host=${config.host}, port=${config.port}, width=${config.width}, height=${config.height}, enableNla=${config.enableNla}, desktopSF=${config.desktopScaleFactor ?? 100}, deviceSF=${config.deviceScaleFactor ?? 100}`);
    rdpLog(`[RDP] ${gateway ? describeGateway(gateway) : 'gateway=none'}`);

    // Ensure FreeRDP helper binary is available (auto-builds if missing)
    await ensureFreeRdpReady();

    const session = rdpManager.create(args.sessionId, config);
    await session.connect();
    await refuseIfLocked(state, opening.origin.vault, () => rdpManager.remove(args.sessionId));

    registerManualSession(state, opening, {
      sessionId: args.sessionId,
      connectionType: 'rdp',
      host,
      port,
      fallbackName: `RDP ${host}`,
      gatewayId,
    });

    // Return server-negotiated dimensions (may differ from requested)
    const dims = session.getDimensions();
    return {
      sessionId: args.sessionId,
      width: dims.width,
      height: dims.height,
    };
  });

  // ── rdp_disconnect ───────────────────────────────────────────────────

  ipcMain.handle('rdp_disconnect', async (_e, args: { sessionId: string }) => {
    await rdpManager.remove(args.sessionId);
  });

  // ── rdp_screenshot ───────────────────────────────────────────────────

  ipcMain.handle('rdp_screenshot', async (_e, args: {
    sessionId: string;
    format?: 'png' | 'jpeg';
    quality?: number;
    region?: { x: number; y: number; width: number; height: number };
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    if (!session.isConnected()) throw new Error('RDP session not connected');

    const fmt: ImageFormat = args.format === 'jpeg'
      ? { type: 'jpeg', quality: args.quality ?? 85 }
      : { type: 'png' };

    let result: { buffer: Buffer; width: number; height: number };
    if (args.region) {
      const r = args.region;
      result = await session.screenshotRegion(r.x, r.y, r.width, r.height, fmt);
    } else {
      result = await session.screenshot(fmt);
    }

    return result.buffer.toString('base64');
  });

  // ── rdp_click ────────────────────────────────────────────────────────

  handleUserInput('rdp_click', async (_e, args: {
    sessionId: string;
    x: number;
    y: number;
    button?: 'left' | 'right' | 'middle';
    doubleClick?: boolean;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    if (!session.isConnected()) throw new Error('RDP session not connected');

    const button = args.button || 'left';
    if (args.doubleClick) {
      session.mouseDoubleClick(args.x, args.y, button);
    } else {
      session.mouseClick(args.x, args.y, button);
    }
  });

  // ── rdp_mouse_down ───────────────────────────────────────────────────

  handleUserInput('rdp_mouse_down', async (_e, args: {
    sessionId: string;
    x: number;
    y: number;
    button?: 'left' | 'right' | 'middle';
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    session.mouseDown(args.x, args.y, args.button || 'left');
  });

  // ── rdp_mouse_up ─────────────────────────────────────────────────────

  handleUserInput('rdp_mouse_up', async (_e, args: {
    sessionId: string;
    x: number;
    y: number;
    button?: 'left' | 'right' | 'middle';
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    session.mouseUp(args.x, args.y, args.button || 'left');
  });

  // ── rdp_mouse_move ───────────────────────────────────────────────────

  handleUserInput('rdp_mouse_move', async (_e, args: {
    sessionId: string;
    x: number;
    y: number;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    session.mouseMove(args.x, args.y);
  });

  // ── rdp_mouse_drag ───────────────────────────────────────────────────

  handleUserInput('rdp_mouse_drag', async (_e, args: {
    sessionId: string;
    fromX: number;
    fromY: number;
    toX: number;
    toY: number;
    button?: 'left' | 'right' | 'middle';
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    if (!session.isConnected()) throw new Error('RDP session not connected');

    session.mouseDrag(args.fromX, args.fromY, args.toX, args.toY, args.button || 'left');
  });

  // ── rdp_mouse_scroll ─────────────────────────────────────────────────

  handleUserInput('rdp_mouse_scroll', async (_e, args: {
    sessionId: string;
    x: number;
    y: number;
    deltaY: number;
    vertical?: boolean;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    session.mouseScroll(args.x, args.y, args.deltaY, args.vertical ?? true);
  });

  // ── rdp_type ─────────────────────────────────────────────────────────

  handleUserInput('rdp_type', async (_e, args: {
    sessionId: string;
    text: string;
    delayMs?: number;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    if (!session.isConnected()) throw new Error('RDP session not connected');

    await session.typeText(args.text, args.delayMs ?? 20);
  });

  // ── rdp_send_key ─────────────────────────────────────────────────────

  handleUserInput('rdp_send_key', async (_e, args: {
    sessionId: string;
    key: string;
    modifiers?: string[];
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    if (!session.isConnected()) throw new Error('RDP session not connected');

    session.sendKey(args.key, args.modifiers || []);
  });

  // ── rdp_key_down ─────────────────────────────────────────────────────

  handleUserInput('rdp_key_down', async (_e, args: {
    sessionId: string;
    key: string;
    code: string;
    modifiers?: string[];
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    session.keyDown(args.key, args.code, args.modifiers || []);
  });

  // ── rdp_key_up ───────────────────────────────────────────────────────

  handleUserInput('rdp_key_up', async (_e, args: {
    sessionId: string;
    key: string;
    code: string;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);
    session.keyUp(args.key, args.code);
  });

  // ── rdp_keys_release ─────────────────────────────────────────────────

  // Letting held keys go is never refused: the tab loses focus as an agent takes the session over.
  ipcMain.handle('rdp_keys_release', async (_e, args: { sessionId: string }) => {
    rdpManager.get(args.sessionId)?.releaseKeys();
  });

  // ── rdp_get_dimensions ───────────────────────────────────────────────

  ipcMain.handle('rdp_get_dimensions', async (_e, args: { sessionId: string }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) throw new Error(`RDP session not found: ${args.sessionId}`);

    return session.getDimensions();
  });

  // ── rdp_request_frame ─────────────────────────────────────────────

  ipcMain.handle('rdp_request_frame', async (_e, args: { sessionId: string }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session || !session.isConnected()) return; // Silently ignore if not available

    session.fillEmptyCanvas();
  });

  // ── rdp_set_on_screen ─────────────────────────────────────────────

  /** Whether the session's tab can be seen; out of sight, it is sent no pictures. */
  ipcMain.handle('rdp_set_on_screen', async (_e, args: { sessionId: string; onScreen: boolean }) => {
    rdpManager.get(args.sessionId)?.setOnScreen(args.onScreen === true);
  });

  // ── rdp_card_picture ──────────────────────────────────────────────

  /** For a session card in view: true when the screen changed and its new picture was sent. */
  ipcMain.handle('rdp_card_picture', async (_e, args: { sessionId: string }) => {
    return rdpManager.get(args.sessionId)?.sendMissedPicture() ?? false;
  });

  // ── rdp_engine_info ──────────────────────────────────────────────

  ipcMain.handle('rdp_engine_info', async () => {
    return {
      freerdpAvailable: isFreeRdpAvailable(),
    };
  });

  // ── rdp_clipboard_send ───────────────────────────────────────────

  handleUserInput('rdp_clipboard_send', async (_e, args: {
    sessionId: string;
    text: string;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session || !session.isConnected()) return;
    session.sendClipboard(args.text);
  });

  // ── rdp_clipboard_sync ───────────────────────────────────────────

  handleUserInput('rdp_clipboard_sync', async (_e, args: {
    sessionId: string;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session || !session.isConnected()) return;
    await session.syncLocalClipboardToRemote();
  });

  // ── rdp_clipboard_files_request ─────────────────────────────────

  ipcMain.handle('rdp_clipboard_files_request', async (_e, args: {
    sessionId: string;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session || !session.isConnected()) return;
    session.requestRemoteFiles();
  });

  // ── rdp_clipboard_files_dismiss ─────────────────────────────────

  ipcMain.handle('rdp_clipboard_files_dismiss', async (_e, args: {
    sessionId: string;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) return;
    session.dismissRemoteFiles();
  });

  // ── rdp_clipboard_files_info ──────────────────────────────────

  ipcMain.handle('rdp_clipboard_files_info', async (_e, args: {
    sessionId: string;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session) return { files: [] };
    return { files: session.getRemoteFiles() };
  });

  // ── rdp_resize ────────────────────────────────────────────────────

  ipcMain.handle('rdp_resize', async (_e, args: {
    sessionId: string;
    width: number;
    height: number;
    desktopScaleFactor?: number;
    deviceScaleFactor?: number;
  }) => {
    const session = rdpManager.get(args.sessionId);
    if (!session || !session.isConnected()) return;

    await session.resize(args.width, args.height, args.desktopScaleFactor, args.deviceScaleFactor);
  });
}
