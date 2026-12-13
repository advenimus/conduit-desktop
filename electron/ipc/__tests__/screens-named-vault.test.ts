// @vitest-environment node
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { PERSONAL_ID, TEAM, TEAM_ID, touched, twoOpenVaults, type TwoOpenVaults } from './two-open-vaults.js';

const handlers = new Map<string, (event: unknown, args?: unknown) => Promise<unknown>>();
vi.mock('electron', () => ({
  ipcMain: { handle: (channel: string, fn: (event: unknown, args?: unknown) => Promise<unknown>) => handlers.set(channel, fn) },
  dialog: {},
}));

let state: TwoOpenVaults;
vi.mock('../../services/state.js', () => ({ AppState: { getInstance: () => state } }));

/** Each service a handler hands the vault to touches it once, so the log shows which vault it got. */
const touch = (vault: { touch(): unknown }) => vault.touch();
vi.mock('../../services/secrets/embedded-secrets.js', () => ({
  createEmbeddedSecret: touch,
  ownedSecrets: (v: { touch(): unknown }) => (touch(v), []),
  cleanupOrphans: touch,
  encryptAllPlaintext: touch,
  updateWithSecrets: (v: { touch(): unknown }) => (touch(v), { entry: {}, converted: 0 }),
}));
vi.mock('../../services/knowledge/kb-store.js', () => ({
  createArticle: touch,
  updateArticle: touch,
  verifyArticle: touch,
  keepAgentEdits: touch,
  undoAgentEdits: touch,
  restoreRevision: touch,
  requireArticle: touch,
}));
vi.mock('../../services/knowledge/kb-notes.js', () => ({
  splitNotesIntoArticles: (v: { touch(): unknown }) => (touch(v), []),
  dismissMigration: touch,
  logChange: touch,
}));
vi.mock('../../services/vault/export-import.js', () => ({
  exportVault: touch,
  importIntoVault: touch,
  decryptAndPreview: () => ({}),
}));
vi.mock('../../services/import/rdm-parser.js', () => ({ parseRdmFile: () => [], mapToPreviewEntries: () => [] }));
vi.mock('../../services/import/rdm-importer.js', () => ({ detectDuplicates: (_e: unknown, v: { touch(): unknown }) => touch(v), executeImport: (v: { touch(): unknown }) => touch(v) }));

const { registerFolderHandlers } = await import('../folder.js');
const { registerSecretHandlers } = await import('../secrets.js');
const { registerKnowledgeHandlers } = await import('../knowledge.js');
const { registerPasswordHistoryHandlers } = await import('../password-history.js');
const { registerCredentialHandlers } = await import('../credential.js');
const { registerExportImportHandlers } = await import('../export-import.js');
const { registerImportHandlers } = await import('../import.js');
const { VAULT_NOT_OPEN_MESSAGE } = await import('../manual-session.js');
const { NO_VAULT_NAMED_MESSAGE } = await import('../named-vault.js');

const invoke = (channel: string, args?: unknown) => handlers.get(channel)!({}, args);

beforeEach(() => {
  handlers.clear();
  state = twoOpenVaults();
  registerFolderHandlers();
  registerSecretHandlers();
  registerKnowledgeHandlers();
  registerPasswordHistoryHandlers();
  registerCredentialHandlers(state as never);
  registerExportImportHandlers();
  registerImportHandlers();
});

const LISTS: [string, Record<string, unknown>][] = [
  ['folder_list', {}],
  ['credential_list', {}],
];

const CALLS: [string, Record<string, unknown>][] = [
  ['folder_create', { name: 'New' }],
  ['folder_update', { id: 'f1', name: 'Renamed' }],
  ['folder_delete', { id: 'f1' }],
  ['folder_move', { id: 'f1', parent_id: null }],
  ['secret_create', { owner_id: 'e1', label: 'Key', value: 'v' }],
  ['secret_rename', { id: 'e1', label: 'Key' }],
  ['secret_set_value', { id: 'e1', value: 'v' }],
  ['secret_list_owned', { owner_id: 'e1' }],
  ['secret_cleanup_orphans', { owner_id: 'e1' }],
  ['secret_encrypt_entry', { id: 'e1' }],
  ['secret_encrypt_all', {}],
  ['kb_create', { title: 'Article' }],
  ['kb_update', { id: 'e1', content: 'x' }],
  ['kb_verify', { id: 'e1', still_true: true }],
  ['kb_keep', { id: 'e1' }],
  ['kb_undo', { id: 'e1' }],
  ['kb_restore', { id: 'e1', at: '2026-01-01' }],
  ['kb_delete', { id: 'e1' }],
  ['kb_split_notes', { entry_id: 'e1', notes_after: 'keep' }],
  ['kb_dismiss_migration', { entry_id: 'e1' }],
  ['kb_log', { entry_id: 'e1', text: 'did a thing' }],
  ['password_history_list', { entry_id: 'e1' }],
  ['password_history_delete', { id: 'h1' }],
  ['credential_get', { id: 'e1' }],
  ['credential_create', { name: 'Login' }],
  ['credential_update', { id: 'e1', password: 'new' }],
  ['credential_delete', { id: 'e1' }],
  ['export_execute', { scope: 'full', passphrase: 'p', outputPath: '/tmp/x' }],
  ['import_execute_export', { filePath: '/tmp/x', passphrase: 'p' }],
  ['import_parse_rdm', { filePath: '/tmp/x.rdm' }],
  ['import_execute_rdm', { filePath: '/tmp/x.rdm' }],
];

describe('vault screens act on the vault they name, with another vault in front', () => {
  it.each([...LISTS, ...CALLS])('%s reaches only the named vault', async (channel, args) => {
    await invoke(channel, { ...args, vaultId: PERSONAL_ID }).catch(() => undefined);

    expect(state.log.length).toBeGreaterThan(0);
    expect(touched(state.log)).toEqual(['A']);
  });

  it.each(CALLS)('%s refuses a vault that is not open and touches none', async (channel, args) => {
    await expect(invoke(channel, { ...args, vaultId: 'lin-B' })).rejects.toThrow(VAULT_NOT_OPEN_MESSAGE);
    await expect(invoke(channel, { ...args, vaultId: null })).rejects.toThrow(NO_VAULT_NAMED_MESSAGE);

    expect(state.log).toEqual([]);
  });

  it.each(LISTS)('%s lists nothing for a vault that is not open', async (channel) => {
    expect(await invoke(channel, { vaultId: 'lin-B' })).toEqual([]);
    expect(state.log).toEqual([]);
  });
});

describe('the team audit log follows the named vault', () => {
  it('a folder change in the personal vault writes no team audit, though a team vault is in front', async () => {
    await invoke('folder_create', { name: 'New', vaultId: PERSONAL_ID });
    await invoke('password_history_delete', { id: 'h1', vaultId: PERSONAL_ID });
    await invoke('credential_update', { id: 'e1', password: 'new', vaultId: PERSONAL_ID });

    expect(state.recordAuditEvent).not.toHaveBeenCalled();
  });

  it('a folder change in a team vault goes to that vault’s team', async () => {
    state.openVaults.activate(PERSONAL_ID);

    await invoke('folder_delete', { id: 'f1', vaultId: TEAM_ID });

    expect(state.recordAuditEvent).toHaveBeenCalledWith(expect.objectContaining({ action: 'folder_delete', teamId: TEAM, teamVaultId: TEAM_ID }));
  });
});

describe('a caller that names no vault', () => {
  it('is refused and reaches no vault, not even the one in front', async () => {
    await expect(invoke('folder_create', { name: 'New' })).rejects.toThrow(NO_VAULT_NAMED_MESSAGE);

    expect(touched(state.log)).toEqual([]);
  });
});

describe('a credential password change whose history cannot be kept', () => {
  it('still saves the credential, and says so in the log', async () => {
    state = twoOpenVaults({ personalFailing: ['recordPasswordHistory'] });
    registerCredentialHandlers(state as never);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    await invoke('credential_update', { id: 'e1', password: 'new', vaultId: PERSONAL_ID });
    expect(state.log).toContain('A.updateCredential');
    expect(warn).toHaveBeenCalledWith('[credential] the old password could not be kept in the history', { name: 'Error' });
    warn.mockRestore();
  });
});
