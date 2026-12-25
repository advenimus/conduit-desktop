/**
 * Vault export/import service.
 *
 * Exports vault data (folders + entries with decrypted secrets) to an
 * encrypted `.conduit-export` file, and imports from such files into
 * any vault (personal or team).
 *
 * File format: [version(1 byte=0x01) | salt(32) | nonce(12) | encrypted_json | auth_tag(16)]
 *
 * The JSON payload is encrypted with AES-256-GCM using a key derived
 * from a user-provided passphrase via PBKDF2-SHA256 (600k iterations),
 * domain-separated with 'conduit-export-v1'.
 */

import crypto from 'node:crypto';
import fs from 'node:fs';
import { withPasswordKey } from './password-key.js';
import type { ConduitVault, EntryFull, FolderData, UpdateEntryInput } from './vault.js';

// ── Constants ──────────────────────────────────────────────────────

const VERSION = 0x01;
const SALT_LEN = 32;
const NONCE_LEN = 12;
const TAG_LEN = 16;
const MIN_BLOB_SIZE = 1 + SALT_LEN + NONCE_LEN + TAG_LEN;
const MAX_EXPORT_SIZE = 100 * 1024 * 1024; // 100 MB
const EXPORT_KDF_CONTEXT = Buffer.from('conduit-export-v1');
const VALID_ENTRY_TYPES = new Set(['ssh', 'rdp', 'vnc', 'web', 'credential', 'document', 'command']);

// ── Types ──────────────────────────────────────────────────────────

export interface ExportFolder {
  id: string;
  name: string;
  parent_id: string | null;
  sort_order: number;
  icon: string | null;
  color: string | null;
  created_at: string;
  updated_at: string;
}

export interface ExportEntry {
  id: string;
  name: string;
  entry_type: string;
  folder_id: string | null;
  /** Missing in exports from before nesting was exported. */
  parent_entry_id?: string | null;
  host: string | null;
  port: number | null;
  username: string | null;
  password: string | null;
  private_key: string | null;
  domain: string | null;
  credential_id: string | null;
  config: Record<string, unknown>;
  tags: string[];
  notes: string | null;
  credential_type: string | null;
  sort_order: number;
  icon: string | null;
  color: string | null;
  is_favorite: boolean;
  created_at: string;
  updated_at: string;
}

export interface ExportPayload {
  format_version: 1;
  exported_at: string;
  source_vault_name: string;
  scope: 'full' | 'folder';
  scope_path: string | null;
  folders: ExportFolder[];
  entries: ExportEntry[];
}

export interface ExportOptions {
  scope: 'full' | 'folder';
  folderIds?: string[];
  passphrase: string;
  outputPath: string;
}

export interface ImportPreview {
  source_vault_name: string;
  exported_at: string;
  scope: string;
  scope_path: string | null;
  folder_count: number;
  entry_count: number;
  entry_type_counts: Record<string, number>;
  folder_tree: Array<{ id: string; name: string; parent_id: string | null }>;
}

/** Reserved for future use. */
export type ImportOptions = Record<string, never>;

export interface ImportResult {
  foldersCreated: number;
  entriesCreated: number;
  credentialRefsRemapped: number;
  credentialRefsCleared: number;
}

// ── Crypto helpers ─────────────────────────────────────────────────

const exportSalt = (salt: Buffer): Buffer => Buffer.concat([salt, EXPORT_KDF_CONTEXT]);

function encryptPayload(json: string, key: Buffer, salt: Buffer): Buffer {
  const nonce = crypto.randomBytes(NONCE_LEN);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, nonce);
  const ciphertext = Buffer.concat([cipher.update(json, 'utf-8'), cipher.final()]);
  const tag = cipher.getAuthTag();

  return Buffer.concat([
    Buffer.from([VERSION]),
    salt,
    nonce,
    ciphertext,
    tag,
  ]);
}

async function decryptPayload(blob: Buffer, passphrase: string): Promise<string> {
  if (blob.length < MIN_BLOB_SIZE) {
    throw new Error('Export file is too short or corrupted');
  }

  const version = blob[0];
  if (version !== VERSION) {
    throw new Error(`Unsupported export format version: ${version}`);
  }

  let offset = 1;
  const salt = blob.subarray(offset, offset + SALT_LEN);
  offset += SALT_LEN;

  const nonce = blob.subarray(offset, offset + NONCE_LEN);
  offset += NONCE_LEN;

  const tag = blob.subarray(blob.length - TAG_LEN);
  const ciphertext = blob.subarray(offset, blob.length - TAG_LEN);

  return withPasswordKey(passphrase, exportSalt(salt), (key) => {
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, nonce);
    decipher.setAuthTag(tag);

    try {
      return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf-8');
    } catch {
      throw new Error('Incorrect passphrase — please check and try again.');
    }
  });
}

// ── Export ──────────────────────────────────────────────────────────

/**
 * Export vault data to an encrypted .conduit-export file. The vault is read only once the key is
 * made, so nothing decrypted waits for it and a vault locked meanwhile is not exported.
 */
export async function exportVault(vault: ConduitVault, options: ExportOptions): Promise<{ folderCount: number; entryCount: number }> {
  const salt = crypto.randomBytes(SALT_LEN);
  return withPasswordKey(options.passphrase, exportSalt(salt), (key) => writeExport(vault, options, key, salt));
}

function writeExport(vault: ConduitVault, options: ExportOptions, key: Buffer, salt: Buffer): { folderCount: number; entryCount: number } {
  if (!vault.isUnlocked()) {
    throw new Error('Vault must be unlocked to export');
  }

  const allFolders = vault.listFolders();
  const allEntries = vault.listEntries();

  let scopeFolders: FolderData[];
  let scopeEntryIds: Set<string>;
  let scopePath: string | null = null;

  if (options.scope === 'folder' && options.folderIds && options.folderIds.length > 0) {
    // Collect all selected folders and their descendants
    const folderIdSet = new Set<string>();
    const queue: string[] = [];

    for (const fid of options.folderIds) {
      folderIdSet.add(fid);
      queue.push(fid);
    }

    // BFS to find all descendant folders
    while (queue.length > 0) {
      const parentId = queue.shift()!;
      for (const f of allFolders) {
        if (f.parent_id === parentId && !folderIdSet.has(f.id)) {
          folderIdSet.add(f.id);
          queue.push(f.id);
        }
      }
    }

    scopeFolders = allFolders.filter(f => folderIdSet.has(f.id));

    // Collect entries in those folders, plus everything nested under them (articles, secrets, children)
    scopeEntryIds = new Set(
      allEntries.filter(e => e.folder_id && folderIdSet.has(e.folder_id)).map(e => e.id)
    );
    let grew = true;
    while (grew) {
      grew = false;
      for (const e of allEntries) {
        if (e.parent_entry_id && scopeEntryIds.has(e.parent_entry_id) && !scopeEntryIds.has(e.id)) {
          scopeEntryIds.add(e.id);
          grew = true;
        }
      }
    }

    // Build scope_path from the selected folder names
    const selectedNames = options.folderIds
      .map(id => allFolders.find(f => f.id === id)?.name)
      .filter(Boolean);
    scopePath = selectedNames.join(', ');
  } else {
    scopeFolders = allFolders;
    scopeEntryIds = new Set(allEntries.map(e => e.id));
  }

  // Get full entry data (with decrypted secrets)
  const exportEntries: ExportEntry[] = [];
  for (const meta of allEntries) {
    if (!scopeEntryIds.has(meta.id)) continue;
    const full: EntryFull = vault.getEntry(meta.id);
    exportEntries.push({
      id: full.id,
      name: full.name,
      entry_type: full.entry_type,
      folder_id: full.folder_id,
      parent_entry_id: full.parent_entry_id,
      host: full.host,
      port: full.port,
      username: full.username,
      password: full.password,
      private_key: full.private_key,
      domain: full.domain,
      credential_id: full.credential_id,
      config: full.config,
      tags: full.tags,
      notes: full.notes,
      credential_type: full.credential_type,
      sort_order: full.sort_order,
      icon: full.icon,
      color: full.color,
      is_favorite: full.is_favorite,
      created_at: full.created_at,
      updated_at: full.updated_at,
    });
  }

  // Build export folders
  const exportFolders: ExportFolder[] = scopeFolders.map(f => ({
    id: f.id,
    name: f.name,
    parent_id: f.parent_id,
    sort_order: f.sort_order,
    icon: f.icon,
    color: f.color,
    created_at: f.created_at,
    updated_at: f.updated_at,
  }));

  // Derive vault name from file path
  const vaultPath = vault.getFilePath();
  const vaultName = vaultPath.split(/[/\\]/).pop()?.replace('.conduit', '') ?? 'Vault';

  const payload: ExportPayload = {
    format_version: 1,
    exported_at: new Date().toISOString(),
    source_vault_name: vaultName,
    scope: options.scope,
    scope_path: scopePath,
    folders: exportFolders,
    entries: exportEntries,
  };

  const json = JSON.stringify(payload);
  const encrypted = encryptPayload(json, key, salt);
  fs.writeFileSync(options.outputPath, encrypted);

  return { folderCount: exportFolders.length, entryCount: exportEntries.length };
}

// ── Validation ─────────────────────────────────────────────────────

function readExportFile(filePath: string): Buffer {
  const stat = fs.statSync(filePath);
  if (stat.size > MAX_EXPORT_SIZE) {
    throw new Error(`Export file is too large (${(stat.size / 1024 / 1024).toFixed(1)} MB). Maximum is 100 MB.`);
  }
  if (stat.size < MIN_BLOB_SIZE) {
    throw new Error('Export file is too short or corrupted');
  }
  return fs.readFileSync(filePath);
}

function validatePayload(raw: unknown): ExportPayload {
  if (!raw || typeof raw !== 'object') {
    throw new Error('Invalid export: payload is not an object');
  }
  const obj = raw as Record<string, unknown>;
  if (obj.format_version !== 1) {
    throw new Error(`Unsupported export format version: ${obj.format_version}`);
  }
  if (!Array.isArray(obj.folders)) {
    throw new Error('Invalid export: missing folders array');
  }
  if (!Array.isArray(obj.entries)) {
    throw new Error('Invalid export: missing entries array');
  }
  for (const entry of obj.entries) {
    const e = entry as Record<string, unknown>;
    if (!e.id || !e.name || !e.entry_type) {
      throw new Error('Invalid export: entry missing required fields (id, name, entry_type)');
    }
    if (!VALID_ENTRY_TYPES.has(e.entry_type as string)) {
      throw new Error(`Invalid export: unknown entry type "${e.entry_type}"`);
    }
  }
  for (const folder of obj.folders) {
    const f = folder as Record<string, unknown>;
    if (!f.id || !f.name) {
      throw new Error('Invalid export: folder missing required fields (id, name)');
    }
  }
  return raw as ExportPayload;
}

async function openExportFile(filePath: string, passphrase: string): Promise<ExportPayload> {
  const json = await decryptPayload(readExportFile(filePath), passphrase);
  return validatePayload(JSON.parse(json));
}

// ── Preview ────────────────────────────────────────────────────────

/**
 * Decrypt and preview an export file without importing.
 * Returns metadata with secrets stripped.
 */
export async function decryptAndPreview(filePath: string, passphrase: string): Promise<ImportPreview> {
  const payload = await openExportFile(filePath, passphrase);

  // Count entry types
  const typeCounts: Record<string, number> = {};
  for (const entry of payload.entries) {
    typeCounts[entry.entry_type] = (typeCounts[entry.entry_type] ?? 0) + 1;
  }

  return {
    source_vault_name: payload.source_vault_name,
    exported_at: payload.exported_at,
    scope: payload.scope,
    scope_path: payload.scope_path,
    folder_count: payload.folders.length,
    entry_count: payload.entries.length,
    entry_type_counts: typeCounts,
    folder_tree: payload.folders.map(f => ({ id: f.id, name: f.name, parent_id: f.parent_id })),
  };
}

// ── Import ─────────────────────────────────────────────────────────

/**
 * Import entries and folders from a .conduit-export file into a vault.
 *
 * For full-vault exports: everything is imported into the vault root.
 * For folder exports: root-level folders (parent not in export) are matched
 * by name to existing root-level folders in the vault, or created if no match.
 *
 * Imported writes are not interactive edits, so an open sync conflict stays
 * open (docs/MULTI_DEVICE_SYNC.md 4.2 step 5).
 */
export async function importIntoVault(
  vault: ConduitVault,
  filePath: string,
  passphrase: string,
  _options: ImportOptions = {},
): Promise<ImportResult> {
  const payload = await openExportFile(filePath, passphrase);
  return vault.runNonInteractive(() => importPayload(vault, payload));
}

function importPayload(vault: ConduitVault, payload: ExportPayload): ImportResult {
  if (!vault.isUnlocked()) {
    throw new Error('Vault must be unlocked to import');
  }

  const exportFolderIds = new Set(payload.folders.map(f => f.id));
  const isFolderScope = payload.scope === 'folder';

  // Sort folders by depth (parents first) for topological creation order
  const sortedFolders = topologicalSortFolders(payload.folders);

  let foldersCreated = 0;
  let entriesCreated = 0;
  let credentialRefsRemapped = 0;
  let credentialRefsCleared = 0;

  // For folder-scoped imports, build a name→id map of existing root-level folders
  // so we can match exported root folders by name instead of always creating new ones
  const existingRootFolderMap = new Map<string, string>();
  if (isFolderScope) {
    for (const f of vault.listFolders()) {
      if (!f.parent_id) {
        // Only use the first folder with that name (avoid ambiguity)
        if (!existingRootFolderMap.has(f.name)) {
          existingRootFolderMap.set(f.name, f.id);
        }
      }
    }
  }

  // Create folders, capturing old→new ID mapping from the vault's returned IDs
  const actualFolderIdMap = new Map<string, string>();

  for (const folder of sortedFolders) {
    const isRootInExport = !folder.parent_id || !exportFolderIds.has(folder.parent_id);

    if (isRootInExport && isFolderScope) {
      // For folder-scoped imports, try to match by name to an existing root folder
      const existingId = existingRootFolderMap.get(folder.name);
      if (existingId) {
        actualFolderIdMap.set(folder.id, existingId);
        // Don't increment foldersCreated — we're reusing an existing folder
        continue;
      }
    }

    let parentId: string | null;
    if (folder.parent_id && exportFolderIds.has(folder.parent_id)) {
      parentId = actualFolderIdMap.get(folder.parent_id) ?? null;
    } else {
      parentId = null;
    }

    const created = vault.createFolder({
      name: folder.name,
      parent_id: parentId,
      icon: folder.icon,
      color: folder.color,
    });
    // Restore sort_order (createFolder defaults to 0)
    if (folder.sort_order !== 0) {
      vault.updateFolder(created.id, { sort_order: folder.sort_order });
    }
    actualFolderIdMap.set(folder.id, created.id);
    foldersCreated++;
  }

  // Build a set of credential entry IDs in the export (for remapping credential_id)
  const exportEntryIds = new Set(payload.entries.map(e => e.id));

  // Credentials first so credential_id refs resolve; within them, unlinked ones first because an RD Gateway's login can link another.
  const linksCredential = (e: ExportEntry) => Number(!!e.credential_id || typeof e.config?.gatewayCredentialId === 'string');
  const credentialEntries = payload.entries
    .filter(e => e.entry_type === 'credential')
    .sort((a, b) => linksCredential(a) - linksCredential(b));
  const otherEntries = payload.entries.filter(e => e.entry_type !== 'credential');

  const actualEntryIdMap = new Map<string, string>();
  // Keyed by export id; linkImportedEntries builds on these so its remaps keep the gateway remap.
  const createdConfigs = new Map<string, Record<string, unknown> | undefined>();

  const createEntry = (entry: ExportEntry) => {
    // Remap folder_id
    let folderId: string | null = null;
    if (entry.folder_id) {
      folderId = actualFolderIdMap.get(entry.folder_id) ?? null;
    }

    // Remap credential_id
    let credentialId: string | null = null;
    if (entry.credential_id) {
      if (exportEntryIds.has(entry.credential_id)) {
        // The referenced credential is in the export — use remapped ID
        credentialId = actualEntryIdMap.get(entry.credential_id) ?? null;
        if (credentialId) {
          credentialRefsRemapped++;
        } else {
          // Credential hasn't been created yet (shouldn't happen since we
          // create credentials first, but handle gracefully)
          credentialRefsCleared++;
        }
      } else {
        // Credential is outside the export — clear the reference
        credentialRefsCleared++;
      }
    }

    const linkedGatewayLogin = entry.config?.gatewayCredentialId;
    const config = remapGatewayLinks(entry.config, actualEntryIdMap);
    if (typeof linkedGatewayLogin === 'string' && linkedGatewayLogin) {
      if (config?.gatewayCredentialId) credentialRefsRemapped++;
      else credentialRefsCleared++;
    }

    const created = vault.createEntry({
      name: entry.name,
      entry_type: entry.entry_type as 'ssh' | 'rdp' | 'vnc' | 'web' | 'credential',
      folder_id: folderId,
      host: entry.host,
      port: entry.port,
      username: entry.username,
      password: entry.password,
      domain: entry.domain,
      private_key: entry.private_key,
      credential_id: credentialId,
      config,
      tags: entry.tags,
      notes: entry.notes,
      credential_type: entry.credential_type,
      icon: entry.icon,
      color: entry.color,
    });

    // Restore sort_order and is_favorite (createEntry defaults to 0/false)
    if (entry.sort_order !== 0 || entry.is_favorite) {
      vault.updateEntry(created.id, {
        sort_order: entry.sort_order,
        is_favorite: entry.is_favorite,
      });
    }

    actualEntryIdMap.set(entry.id, created.id);
    createdConfigs.set(entry.id, config);
    entriesCreated++;
  };

  // Create credentials first, then the rest
  for (const entry of credentialEntries) {
    createEntry(entry);
  }
  for (const entry of otherEntries) {
    createEntry(entry);
  }

  linkImportedEntries(vault, payload.entries, actualEntryIdMap, createdConfigs);

  return {
    foldersCreated,
    entriesCreated,
    credentialRefsRemapped,
    credentialRefsCleared,
  };
}

// ── Helpers ────────────────────────────────────────────────────────

function withoutKey(config: Record<string, unknown>, key: string): Record<string, unknown> {
  const { [key]: _dropped, ...rest } = config;
  return rest;
}

/** Re-points gatewayId and gatewayCredentialId at imported ids. A gateway outside the import keeps its old id so connecting fails with "was deleted" instead of silently skipping the gateway; a missing login keeps the saved-credential choice so connecting says it has none. */
export function remapGatewayLinks(
  config: Record<string, unknown> | undefined,
  idMap: ReadonlyMap<string, string>,
): Record<string, unknown> | undefined {
  if (!config) return config;
  let next = config;
  for (const key of ['gatewayId', 'gatewayCredentialId'] as const) {
    const oldId = next[key];
    if (typeof oldId !== 'string' || !oldId) continue;
    const newId = idMap.get(oldId);
    if (newId) next = { ...next, [key]: newId };
    else if (key === 'gatewayCredentialId') next = withoutKey(next, key);
  }
  return next;
}

const REF_ID_RE = /\{\{(secret|cred):([0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12})/g;

/**
 * Imported entries get new ids, so restore nesting and point secret refs and embedded-secret owners
 * at the new ids (docs/KNOWLEDGE_BASE.md). Runs after every entry exists.
 */
function linkImportedEntries(
  vault: ConduitVault,
  entries: ExportEntry[],
  idMap: Map<string, string>,
  createdConfigs: ReadonlyMap<string, Record<string, unknown> | undefined>,
): void {
  const mapped = (id: string) => idMap.get(id) ?? idMap.get(id.toLowerCase());
  const remapRefs = (text: string) => text.replace(REF_ID_RE, (whole, kind: string, id: string) => {
    const next = mapped(id);
    return next ? `{{${kind}:${next}` : whole;
  });

  for (const entry of entries) {
    const newId = idMap.get(entry.id);
    if (!newId) continue;
    const patch: UpdateEntryInput = {};
    const parent = entry.parent_entry_id ? mapped(entry.parent_entry_id) : undefined;
    if (parent) patch.parent_entry_id = parent;
    if (entry.notes) {
      const notes = remapRefs(entry.notes);
      if (notes !== entry.notes) patch.notes = notes;
    }
    const baseConfig = (createdConfigs.has(entry.id) ? createdConfigs.get(entry.id) : entry.config) ?? {};
    let config = baseConfig;
    if (typeof config.content === 'string') {
      const content = remapRefs(config.content);
      if (content !== config.content) config = { ...config, content };
    }
    // Undo and restore bring revision text back, so its refs must point at the new ids too.
    if (Array.isArray(config.kb_history)) {
      const history = config.kb_history as Array<{ content?: unknown } | null>;
      let changed = false;
      const remapped = history.map((rev) => {
        if (typeof rev?.content !== 'string') return rev;
        const next = remapRefs(rev.content);
        if (next === rev.content) return rev;
        changed = true;
        return { ...rev, content: next };
      });
      if (changed) config = { ...config, kb_history: remapped };
    }
    const embedded = config.embedded as { owner_id?: string; pending_for?: string } | undefined;
    if (embedded && typeof embedded === 'object') {
      const owner = embedded.owner_id ? mapped(embedded.owner_id) : undefined;
      const pendingFor = embedded.pending_for ? mapped(embedded.pending_for) : undefined;
      if (owner || pendingFor) config = { ...config, embedded: { ...embedded, ...(owner ? { owner_id: owner } : {}), ...(pendingFor ? { pending_for: pendingFor } : {}) } };
    }
    if (config !== baseConfig) patch.config = config;
    if (Object.keys(patch).length > 0) vault.updateEntry(newId, patch);
  }
}

function topologicalSortFolders(folders: ExportFolder[]): ExportFolder[] {
  const folderMap = new Map(folders.map(f => [f.id, f]));
  const exportIds = new Set(folders.map(f => f.id));
  const sorted: ExportFolder[] = [];
  const visited = new Set<string>();
  const visiting = new Set<string>(); // cycle detection

  const visit = (folder: ExportFolder) => {
    if (visited.has(folder.id)) return;
    if (visiting.has(folder.id)) {
      // Cycle detected — skip this folder's parent link
      visiting.delete(folder.id);
      visited.add(folder.id);
      sorted.push(folder);
      return;
    }
    visiting.add(folder.id);

    // Visit parent first (if it's in the export)
    if (folder.parent_id && exportIds.has(folder.parent_id)) {
      const parent = folderMap.get(folder.parent_id);
      if (parent) visit(parent);
    }

    visiting.delete(folder.id);
    visited.add(folder.id);
    sorted.push(folder);
  };

  for (const folder of folders) {
    visit(folder);
  }

  return sorted;
}
