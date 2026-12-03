/**
 * VNC IPC handler registration.
 *
 * The main process logs each session in and holds its connection; the window's noVNC view
 * connects as a second viewer through the WS-TCP bridge. Autotype's keys go on the main-process
 * connection; keys and clicks on the screen itself still go through the view.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { handleUserInput } from './user-input.js';
import { openingManualSession, registerManualSession } from './manual-session.js';
import { openingLogin } from '../services/session-login.js';
import type { ConduitVault } from '../services/vault/vault.js';

export function registerVncHandlers(): void {
  const vncManager = AppState.getInstance().vncManager;

  // ── Session lifecycle ─────────────────────────────────────────────

  ipcMain.handle(
    'vnc_connect',
    async (_e, args: {
      sessionId: string;
      host: string;
      port?: number;
      /** Only for a quick connect; an entry's login is read from its vault. */
      password?: string;
      username?: string;
      /** A stored login the user picked, in the named vault. */
      credentialId?: string | null;
      /** The open vault the entry is in; absent for a quick connect. */
      vaultId?: string | null;
      /** The entry the user opened; absent for a quick connect. */
      entryId?: string | null;
    }) => {
      const state = AppState.getInstance();
      const opening = openingManualSession<ConduitVault>(state, { vaultId: args.vaultId, entryId: args.entryId, uses: [args.credentialId] });
      const login = openingLogin(state, opening, args.credentialId, { username: args.username, password: args.password });
      await vncManager.create(args.sessionId, {
        host: args.host,
        port: args.port ?? 5900,
        password: login.password,
        username: login.username,
      });
      const { wsUrl } = await vncManager.connect(args.sessionId);

      registerManualSession(state, opening, {
        sessionId: args.sessionId,
        connectionType: 'vnc',
        host: args.host,
        port: args.port ?? 5900,
        fallbackName: `VNC ${args.host}`,
      });

      const session = vncManager.getOrThrow(args.sessionId);
      return {
        ...session.getInfo(),
        wsUrl,
      };
    }
  );

  ipcMain.handle('vnc_disconnect', async (_e, args: { sessionId: string }) => {
    vncManager.disconnect(args.sessionId);
  });

  /**
   * Renderer fetches WS URL + credentials for a session.
   * Used when VncView mounts (e.g., after tab switch or MCP-created session).
   */
  ipcMain.handle('vnc_get_ws_info', async (_e, args: { sessionId: string }) => {
    const session = vncManager.getOrThrow(args.sessionId);
    return {
      wsUrl: session.wsUrl,
      credentials: {
        password: session.config.password,
        username: session.config.username,
      },
    };
  });

  // ── The window's own input, sent on the main-process connection ──

  const sessionOf = (id: string) => {
    const session = vncManager.get(id);
    if (!session) throw new Error(`VNC session not found: ${id}`);
    return session;
  };

  handleUserInput(
    'vnc_click',
    async (_e, args: { sessionId: string; x: number; y: number; button?: string }) => {
      sessionOf(args.sessionId).click(args.x, args.y, args.button);
    }
  );

  handleUserInput('vnc_type', async (_e, args: { sessionId: string; text: string }) => {
    sessionOf(args.sessionId).type(args.text);
  });

  handleUserInput(
    'vnc_send_key',
    async (_e, args: { sessionId: string; key: string; modifiers?: string[] }) => {
      sessionOf(args.sessionId).sendKey(args.key, args.modifiers ?? []);
    }
  );

  handleUserInput(
    'vnc_mouse_move',
    async (_e, args: { sessionId: string; x: number; y: number }) => {
      sessionOf(args.sessionId).mouseMove(args.x, args.y);
    }
  );

  handleUserInput(
    'vnc_mouse_scroll',
    async (_e, args: { sessionId: string; x: number; y: number; deltaY: number; vertical?: boolean }) => {
      sessionOf(args.sessionId).mouseScroll(args.x, args.y, args.deltaY, args.vertical ?? true);
    }
  );
}
