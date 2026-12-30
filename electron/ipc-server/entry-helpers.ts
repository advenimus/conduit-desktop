import { AppState } from '../services/state.js';

/** Notify the renderer that a vault entry was created or modified (triggers UI refresh). */
export function notifyRendererEntryChanged(): void {
  const mainWindow = AppState.getInstance().getMainWindow();
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('vault:entry-changed');
  }
}

/**
 * Resolve an ID that may be a session ID to the entry the session was opened from. An entry ID,
 * or a session with no entry, passes through unchanged.
 */
export function resolveEntryId(id: string, state: Pick<AppState, 'mcpConnections'>): string {
  return state.mcpConnections.get(id)?.origin.entryId ?? id;
}
