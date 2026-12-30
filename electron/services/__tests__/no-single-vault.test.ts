// @vitest-environment node
/**
 * Every vault is named where it is used: by registry id, lineage id or file. The vault in front is
 * only what the window shows; no main-process code reads or changes vault data through it, and the
 * window and the MCP server never call the removed single-vault accessors.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ELECTRON_DIR = fileURLToPath(new URL('../../', import.meta.url));
const REPO_DIR = path.resolve(ELECTRON_DIR, '..');
const OTHER_DIRS = [path.join(REPO_DIR, 'src'), path.join(REPO_DIR, 'mcp', 'src')];

function sources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((d) => {
    const full = path.join(dir, d.name);
    if (d.isDirectory()) return d.name === '__tests__' || d.name === 'node_modules' ? [] : sources(full);
    return /\.(ts|tsx|cts)$/.test(d.name) && !/\.test\.tsx?$/.test(d.name) ? [full] : [];
  });
}

function relativeToRepo(file: string): string {
  return path.relative(REPO_DIR, file).split(path.sep).join('/');
}

interface Forbidden {
  readonly what: string;
  readonly pattern: RegExp;
  /** Only in this file (relative to electron/); every source when absent. */
  readonly file?: string;
  /** Sources allowed to use it (relative to electron/). */
  readonly except?: readonly string[];
  /** The window keeps its own state of that name (the vault in front); only the main process must not. */
  readonly electronOnly?: boolean;
}

const FORBIDDEN: readonly Forbidden[] = [
  { what: 'the retired encrypted chat database (conduit-chat.db) and its single-vault store', pattern: /\b(chatStore|chatStoreVault|ChatStore)\b|conduit-chat\.db/, electronOnly: true },
  { what: 'AppState.vault (the selected personal vault)', pattern: /\b(state|appState)\.vault\b(?!\w)/, electronOnly: true },
  { what: 'AppState.vault', pattern: /^\s+vault: ConduitVault;|\bthis\.vault\b/m, file: 'services/state.ts' },
  { what: 'currentVaultPath', pattern: /\bcurrentVaultPath\b/, electronOnly: true },
  { what: 'getActiveVault and the team manager single slot', pattern: /\bgetActive(Vault|VaultId|VaultName|TeamId|Sync)\b/ },
  { what: 'personalLockReason', pattern: /\bpersonalLockReason\b/ },
  { what: 'lockPersonalVault (the selected vault)', pattern: /\b(lockPersonalVault|softLockPersonalVault)\b/ },
  { what: 'selected-vault backup getters', pattern: /\b(state|this)\.(cloudSync|localBackup|vaultWatcher|currentMasterPassword)\b/, file: 'services/state.ts' },
  { what: 'selected-vault backup getters', pattern: /\bstate\.(cloudSync|localBackup|vaultWatcher|currentMasterPassword)\b/, electronOnly: true },
  { what: 'teardownBackupServices', pattern: /\bteardownBackupServices\b/ },
  {
    what: 'the sync manager selected vault',
    pattern: /\b(hasSelectedSession|currentLineageId|lockSelected)\b|\bappSync(\(\))?\.(isOpen|isSoftLocked|runtime|lock|getState|deviceLimit|releaseOwnership|renameShared|changePassword)\(\)|\bdeps\.vault\(\)/,
  },
  { what: 'an engine vault with no lineage id', pattern: /\.engineVault\(\)/ },
  { what: 'the vault in front for agent requests', pattern: /\b(frontVault|FrontVaultState|questionVaultOf|QuestionVaultSource|openVaultOf)\b|kind: 'front'/ },
  { what: 'vault_auto_unlock and startup status of one vault', pattern: /\bdecidePlan\b|\bstartupVault:|\bsavedPath:|\bcurrentOn\b/ },
  {
    what: 'the vault in front read outside the window routing',
    pattern: /\.activeId\(\)/,
    electronOnly: true,
    except: ['services/open-vaults.ts', 'ipc/open-vaults.ts', 'services/state.ts'],
  },
];

describe('no single active vault', () => {
  it('no main-process source reads a vault through the vault in front or the selected vault', () => {
    const found: string[] = [];
    for (const file of sources(ELECTRON_DIR)) {
      const text = fs.readFileSync(file, 'utf8');
      const rel = path.relative(ELECTRON_DIR, file).split(path.sep).join('/');
      for (const { what, pattern, file: only, except = [] } of FORBIDDEN) {
        if ((only === undefined || only === rel) && !except.includes(rel) && pattern.test(text)) found.push(`${rel}: ${what}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('no window or MCP server source calls a removed single-vault accessor', () => {
    const found: string[] = [];
    for (const file of OTHER_DIRS.flatMap(sources)) {
      const text = fs.readFileSync(file, 'utf8');
      for (const { what, pattern, file: only, electronOnly } of FORBIDDEN) {
        if (only === undefined && !electronOnly && pattern.test(text)) found.push(`${relativeToRepo(file)}: ${what}`);
      }
    }
    expect(found).toEqual([]);
  });

  it('the scan sees the main-process sources', () => {
    const files = sources(ELECTRON_DIR).map((f) => path.relative(ELECTRON_DIR, f));
    expect(files).toContain(path.join('services', 'state.ts'));
    expect(files).toContain(path.join('ipc-server', 'request-vault.ts'));
    expect(files.some((f) => f.includes('__tests__'))).toBe(false);
  });

  it('the scan sees the window and MCP server sources', () => {
    const files = OTHER_DIRS.flatMap(sources).map(relativeToRepo);
    expect(files).toContain('src/stores/vaultStore.ts');
    expect(files).toContain('src/App.tsx');
    expect(files).toContain('mcp/src/index.ts');
    expect(files.some((f) => f.includes('__tests__'))).toBe(false);
  });
});
