/**
 * Whether this computer's key store protects secrets: the window asks once per start for the note
 * that says why nothing secret is saved, and the team key setup asks for the status to say so too.
 */

import { ipcMain, safeStorage } from 'electron';
import { keyStoreNoteOnce, readKeyStore } from '../services/secure-store/key-store.js';
import { sweepTeamKeyCopies } from '../services/vault/team-crypto.js';

const note = keyStoreNoteOnce(safeStorage, process.platform);

/** At start: no team key copy the key store does not protect stays on disk. The session is checked as auth starts. */
export function sweepUnprotectedSecrets(): void {
  sweepTeamKeyCopies().catch((err: unknown) => {
    console.warn('[key-store] the start check of saved team keys failed', { name: err instanceof Error ? err.name : 'Error' });
  });
}

export function registerKeyStoreHandlers(): void {
  ipcMain.handle('key_store_status', async () => {
    const { usable, reason } = await readKeyStore(safeStorage, process.platform);
    return { usable, reason };
  });
  ipcMain.handle('key_store_note_take', () => note.take());
}
