/**
 * VNC IPC handler registration.
 *
 * The main process logs each session in and holds its one connection. The window's tab draws the
 * frames sent from there (vnc:frame) and sends the user's keys, pointer and clipboard back here.
 * An entry's login is read from its vault here; nothing sent back to the window holds it.
 */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import { ENTRY_TIER_LOCKED_MESSAGE, isEntryTierLockedIn } from '../services/tier-lock.js';
import { manualVncLogin, type VncLoginVault } from '../services/vnc/manual-login.js';
import type { DomKey } from '../services/vnc/keyboard.js';
import type { ConduitVault } from '../services/vault/vault.js';
import { handleUserInput } from './user-input.js';
import { openingManualSession, registerManualSession } from './manual-session.js';

/** The parts of a browser KeyboardEvent the tab sends. */
function domKey(args: Partial<DomKey>): DomKey {
  return {
    key: String(args.key ?? ''),
    code: String(args.code ?? ''),
    location: Number(args.location ?? 0),
    metaKey: args.metaKey === true,
  };
}

export function registerVncHandlers(): void {
  const vncManager = () => AppState.getInstance().vncManager;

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
      /** The open vault the entry is in; absent for a quick connect. */
      vaultId?: string | null;
      /** The entry the user opened; absent for a quick connect. */
      entryId?: string | null;
      /** A stored login the user picked for the entry, in the same vault. */
      credentialId?: string | null;
    }) => {
      const state = AppState.getInstance();
      const opening = openingManualSession<ConduitVault>(state, {
        vaultId: args.vaultId,
        entryId: args.entryId,
        uses: [args.credentialId],
      });
      const vaultRef = opening.origin.vault;
      if (opening.vault && vaultRef && opening.origin.entryId
        && isEntryTierLockedIn(state, { kind: vaultRef.kind, vault: opening.vault }, opening.origin.entryId)) {
        throw new Error(ENTRY_TIER_LOCKED_MESSAGE);
      }
      const login = manualVncLogin(opening.vault as VncLoginVault | null, args, { username: args.username, password: args.password });
      await vncManager().create(args.sessionId, { host: args.host, port: args.port ?? 5900, ...login });
      await vncManager().connect(args.sessionId);

      registerManualSession(state, opening, {
        sessionId: args.sessionId,
        connectionType: 'vnc',
        host: args.host,
        port: args.port ?? 5900,
        fallbackName: `VNC ${args.host}`,
      });

      return vncManager().getOrThrow(args.sessionId).getInfo();
    }
  );

  ipcMain.handle('vnc_disconnect', async (_e, args: { sessionId: string }) => {
    vncManager().disconnect(args.sessionId);
  });

  /** The whole current picture, for a tab that opens or comes back into view. */
  ipcMain.handle('vnc_request_frame', async (_e, args: { sessionId: string }) => {
    vncManager().get(args.sessionId)?.sendFullFrame();
  });

  // ── The window's own input, sent on the main-process connection ──

  const sessionOf = (id: string) => {
    const session = vncManager().get(id);
    if (!session) throw new Error(`VNC session not found: ${id}`);
    return session;
  };

  handleUserInput('vnc_key_down', async (_e, args: { sessionId: string } & Partial<DomKey>) => {
    sessionOf(args.sessionId).keyDown(domKey(args));
  });

  handleUserInput('vnc_key_up', async (_e, args: { sessionId: string } & Partial<DomKey>) => {
    sessionOf(args.sessionId).keyUp(domKey(args));
  });

  // Letting held keys go is never refused: the tab loses focus as an agent takes the session over.
  ipcMain.handle('vnc_keys_release', async (_e, args: { sessionId: string }) => {
    vncManager().get(args.sessionId)?.releaseKeys();
  });

  handleUserInput('vnc_pointer', async (_e, args: { sessionId: string; x: number; y: number; buttons: number }) => {
    sessionOf(args.sessionId).pointer(args.x, args.y, args.buttons);
  });

  handleUserInput('vnc_clipboard_sync', async (_e, args: { sessionId: string }) => {
    await sessionOf(args.sessionId).syncClipboard();
  });

  handleUserInput('vnc_clipboard_send', async (_e, args: { sessionId: string; text: string }) => {
    await sessionOf(args.sessionId).sendClipboard(String(args.text ?? ''));
  });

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
