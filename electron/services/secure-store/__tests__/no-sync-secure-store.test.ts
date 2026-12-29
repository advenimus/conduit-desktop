// @vitest-environment node
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = fileURLToPath(new URL('../../../../', import.meta.url));
const SOURCE_DIRS = ['electron', 'src', 'design-system', 'mcp/src', 'scripts', 'appwrite/src'];
const SKIP_DIRS = new Set(['node_modules', 'dist', 'dist-electron', '__tests__']);
const SOURCE_FILE = /\.(ts|tsx|mts|cts|js|mjs|cjs)$/;
// The sync safeStorage calls, deprecated in Electron 45 and removed in 46.
const SYNC_CALL = /\b(encryptString|decryptString|isEncryptionAvailable)\s*\(/;

function sourceFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP_DIRS.has(entry.name) ? [] : sourceFiles(full);
    return SOURCE_FILE.test(entry.name) ? [full] : [];
  });
}

function syncCallsIn(text: string): string[] {
  return text.split('\n').filter((line) => SYNC_CALL.test(line));
}

describe('the OS secure store is only used through its async calls', () => {
  it('recognises each sync call and leaves the async ones alone', () => {
    expect(syncCallsIn('a.encryptString(x)\nb.decryptString (y)\nc.isEncryptionAvailable()')).toHaveLength(3);
    expect(syncCallsIn('a.encryptStringAsync(x)\nb.decryptStringAsync(y)\nc.isAsyncEncryptionAvailable()')).toEqual([]);
  });

  it('no app source calls the sync safeStorage API', () => {
    const files = SOURCE_DIRS.flatMap((d) => sourceFiles(path.join(ROOT, d)));
    expect(files.length).toBeGreaterThan(100);
    const offenders = files.flatMap((f) => syncCallsIn(fs.readFileSync(f, 'utf8')).map((line) => `${path.relative(ROOT, f)}: ${line.trim()}`));
    expect(offenders).toEqual([]);
  });
});
