/** IPC handlers for the knowledge base screens (docs/KNOWLEDGE_BASE.md). Reads happen in the renderer from the entry store. */

import { ipcMain } from 'electron';
import { AppState } from '../services/state.js';
import type { KbEditorRef } from '../services/knowledge/kb-model.js';
import {
  createArticle,
  keepAgentEdits,
  requireArticle,
  restoreRevision,
  undoAgentEdits,
  updateArticle,
  verifyArticle,
  type ArticleChanges,
  type KbVault,
  type NewArticle,
} from '../services/knowledge/kb-store.js';
import { dismissMigration, logChange, splitNotesIntoArticles } from '../services/knowledge/kb-notes.js';
import { vaultFor } from './named-vault.js';

type Named<T> = T & { vaultId?: unknown };

const ME: KbEditorRef = { kind: 'user', device: 'desktop' };

export function registerKnowledgeHandlers(): void {
  const state = AppState.getInstance();
  const vault = (args: Named<object>, channel: string) => vaultFor(state, args, channel).vault as unknown as KbVault;

  ipcMain.handle('kb_create', async (_e, args: Named<NewArticle>) => {
    const { vaultId: _vaultId, ...article } = args;
    return createArticle(vault(args, 'kb_create'), article, ME);
  });
  ipcMain.handle('kb_update', async (_e, args: Named<{ id: string } & ArticleChanges>) => {
    const { id, vaultId: _vaultId, ...changes } = args;
    return updateArticle(vault(args, 'kb_update'), id, changes, ME);
  });
  ipcMain.handle('kb_verify', async (_e, args: Named<{ id: string; still_true: boolean; note?: string }>) =>
    verifyArticle(vault(args, 'kb_verify'), args.id, args.still_true, args.note, ME));
  ipcMain.handle('kb_keep', async (_e, args: Named<{ id: string }>) => keepAgentEdits(vault(args, 'kb_keep'), args.id));
  ipcMain.handle('kb_undo', async (_e, args: Named<{ id: string }>) => undoAgentEdits(vault(args, 'kb_undo'), args.id));
  ipcMain.handle('kb_restore', async (_e, args: Named<{ id: string; at: string }>) => restoreRevision(vault(args, 'kb_restore'), args.id, args.at));
  ipcMain.handle('kb_delete', async (_e, args: Named<{ id: string }>) => {
    const v = vault(args, 'kb_delete');
    requireArticle(v, args.id);
    v.deleteEntry(args.id);
  });
  ipcMain.handle('kb_split_notes', async (_e, args: Named<{ entry_id: string; notes_after: 'keep' | 'pointer' }>) =>
    splitNotesIntoArticles(vault(args, 'kb_split_notes'), args.entry_id, args.notes_after === 'pointer' ? 'pointer' : 'keep').length);
  ipcMain.handle('kb_dismiss_migration', async (_e, args: Named<{ entry_id: string }>) => dismissMigration(vault(args, 'kb_dismiss_migration'), args.entry_id));
  ipcMain.handle('kb_log', async (_e, args: Named<{ entry_id: string; text: string }>) => logChange(vault(args, 'kb_log'), args.entry_id, args.text, ME));
}
