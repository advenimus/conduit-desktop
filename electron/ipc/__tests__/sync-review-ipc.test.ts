// @vitest-environment node
import path from 'node:path';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { FakeIpc, silenceConsole } from './sync-fakes.js';

const clipboard: string[] = [];
vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  clipboard: { write: async ([item]: Array<{ items: Record<string, string> }>) => void clipboard.push(item.items['text/plain']), readText: async () => '', clear: () => undefined },
  ClipboardItem: class { constructor(readonly items: Record<string, unknown>) {} },
}));
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => ({}) } }));
vi.mock('../../services/sync/app-sync-review.js', () => ({
  listConflictGroups: vi.fn(() => []),
  resolve: vi.fn(async () => ({ conflictCount: 0 })),
  resolveGroup: vi.fn(async () => ({ conflictCount: 0 })),
  snooze: vi.fn(() => ({ conflictCount: 0 })),
  reveal: vi.fn(() => 'hunter2'),
  recoverSecret: vi.fn(async () => true),
  listCandidates: vi.fn(() => []),
  candidatePreview: vi.fn(),
  candidateApply: vi.fn(),
  candidateDiscard: vi.fn(),
  candidateAddFile: vi.fn(async () => 'candidate-7'),
  heldApply: vi.fn(),
  listSnapshots: vi.fn(),
  undoPreview: vi.fn(),
  undoApply: vi.fn(async () => ({ applied: 0 })),
  recentlyDeleted: vi.fn(() => []),
  restoreDeleted: vi.fn(),
  deleteForever: vi.fn(async () => {}),
}));

const review = await import('../../services/sync/app-sync-review.js');
const { registerSyncReviewHandlers } = await import('../sync-review.js');

const VAULT = { engine: {}, replica: {} };

function setup() {
  const ipc = new FakeIpc();
  registerSyncReviewHandlers({ engineVault: (lineageId: string) => (lineageId === 'lineage-a' ? VAULT : null) as never }, ipc);
  return ipc;
}

beforeEach(() => {
  vi.clearAllMocks();
  silenceConsole();
});

describe('sync review IPC channels', () => {
  it('registers every review channel', () => {
    expect([...setup().handlers.keys()].sort()).toEqual(
      [
        'sync_list_conflicts', 'sync_resolve', 'sync_resolve_group', 'sync_snooze', 'sync_copy_secret',
        'sync_recover_undecryptable', 'sync_candidate_list', 'sync_candidate_preview', 'sync_candidate_apply',
        'sync_candidate_discard', 'sync_candidate_add_file', 'sync_held_apply', 'sync_list_snapshots', 'sync_undo_preview',
        'sync_undo_apply', 'sync_recently_deleted', 'sync_restore_deleted', 'sync_delete_permanently',
      ].sort(),
    );
  });

  it('copies a secret version in the main process and tells the window only whether there was one', async () => {
    const ipc = setup();
    const key = { tbl: 1, rowId: 'e1', reg: 'password' };
    clipboard.length = 0;
    await expect(ipc.invoke('sync_copy_secret', { lineageId: 'lineage-a', key, versionId: 'v1' })).resolves.toEqual({ copied: true });
    expect(clipboard).toEqual(['hunter2']);
    vi.mocked(review.reveal).mockReturnValueOnce(null);
    await expect(ipc.invoke('sync_copy_secret', { lineageId: 'lineage-a', key, versionId: 'v2' })).resolves.toEqual({ copied: false });
    expect(clipboard).toEqual(['hunter2']);
  });

  it('wraps recovery results as the contract says', async () => {
    const ipc = setup();
    const key = { tbl: 1, rowId: 'e1', reg: 'password' };
    await expect(ipc.invoke('sync_recover_undecryptable', { lineageId: 'lineage-a', key, versionId: 'v1', oldPassword: 'old' })).resolves.toEqual({ ok: true });
    await expect(ipc.invoke('sync_recover_undecryptable', { lineageId: 'lineage-a', key, versionId: 'v1' })).rejects.toThrow('Invalid sync request: password');
    await expect(ipc.invoke('sync_candidate_add_file', { lineageId: 'lineage-a', path: path.resolve('/tmp/copy.conduit') })).resolves.toEqual({
      candidateId: 'candidate-7',
    });
  });

  it('validates the request objects and choices', async () => {
    const ipc = setup();
    await expect(ipc.invoke('sync_resolve', { lineageId: 'lineage-a', request: 'keep' })).rejects.toThrow('Invalid sync request: request');
    await expect(ipc.invoke('sync_held_apply', { lineageId: 'lineage-a', choice: 'maybe' })).rejects.toThrow('Invalid sync request: held choice');
    await expect(ipc.invoke('sync_candidate_add_file', { lineageId: 'lineage-a', path: 'copy.conduit' })).rejects.toThrow('Invalid sync request: file');
    expect(review.resolve).not.toHaveBeenCalled();
    expect(review.heldApply).not.toHaveBeenCalled();
  });

  it('deletes permanently only chosen rows or everything with all', async () => {
    const ipc = setup();
    await expect(ipc.invoke('sync_delete_permanently', { lineageId: 'lineage-a' })).rejects.toThrow('Invalid sync request: rows');
    await expect(ipc.invoke('sync_delete_permanently', { lineageId: 'lineage-a', rows: [] })).rejects.toThrow('Invalid sync request: rows');
    await ipc.invoke('sync_delete_permanently', { lineageId: 'lineage-a', all: true });
    expect(review.deleteForever).toHaveBeenLastCalledWith(VAULT, undefined, true);
    const rows = [{ tbl: 1, rowId: 'e1' }];
    await ipc.invoke('sync_delete_permanently', { lineageId: 'lineage-a', rows });
    expect(review.deleteForever).toHaveBeenLastCalledWith(VAULT, rows, false);
  });

  it('defaults the undo selection to nothing', async () => {
    const ipc = setup();
    await ipc.invoke('sync_undo_apply', { lineageId: 'lineage-a', snapshotId: 's1' });
    expect(review.undoApply).toHaveBeenCalledWith(VAULT, 's1', [], []);
  });

  it('reviews the open vault the call names, and refuses a call that names none', async () => {
    const ipc = setup();
    await expect(ipc.invoke('sync_list_conflicts', {})).rejects.toThrow('Invalid sync request: vault');
    await expect(ipc.invoke('sync_undo_apply', { snapshotId: 's1' })).rejects.toThrow('Invalid sync request: vault');
    expect(review.undoApply).not.toHaveBeenCalled();
  });
});
