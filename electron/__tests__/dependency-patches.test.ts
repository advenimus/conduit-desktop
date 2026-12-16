// @vitest-environment node
/**
 * patch-package applies each file in patches/ on install (postinstall), and each patch fits one
 * exact version of its package. Every file a patch touches must be installed byte for byte as the
 * patch leaves it (the blob id on its index line), so a missing, stale or loosely fitted patch
 * fails here instead of shipping the unpatched code.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const PATCHES = path.join(ROOT, 'patches');

interface PatchedFile {
  file: string;
  blob: string;
}

const patches = fs
  .readdirSync(PATCHES)
  .filter((name) => name.endsWith('.patch'))
  .map((name) => {
    const [, pkg, version] = /^(.+)\+(\d+\.\d+\.\d+)\.patch$/.exec(name) ?? [];
    const text = fs.readFileSync(path.join(PATCHES, name), 'utf8');
    const files: PatchedFile[] = [...text.matchAll(/^diff --git a\/(\S+) b\/\S+\n(?:.*\n)*?index [0-9a-f]+\.\.([0-9a-f]+)/gm)].map(
      ([, file, blob]) => ({ file: file!, blob: blob! }),
    );
    return { name, pkg: pkg!, version: version!, files };
  });

/** The git blob id of a file's bytes, as a patch's index line gives it. */
function blobId(file: string): string {
  const bytes = fs.readFileSync(path.join(ROOT, file));
  return crypto.createHash('sha1').update(`blob ${bytes.length}\0`).update(bytes).digest('hex');
}

const manifest = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  dependencies: Record<string, string>;
};
const installedVersion = (pkg: string): string =>
  (JSON.parse(fs.readFileSync(path.join(ROOT, 'node_modules', pkg, 'package.json'), 'utf8')) as { version: string }).version;

describe('dependency patches', () => {
  it('include the ssh2 and rfb2 patches', () => {
    expect(patches.map((p) => p.pkg)).toEqual(expect.arrayContaining(['ssh2', 'rfb2']));
  });

  describe.each(patches)('$name', ({ pkg, version, files }) => {
    it('targets a package pinned to exactly that version', () => {
      expect(manifest.dependencies[pkg]).toBe(version);
      expect(installedVersion(pkg)).toBe(version);
    });

    it('is applied to every file it touches', () => {
      expect(files.length).toBeGreaterThan(0);
      for (const { file, blob } of files) {
        expect(fs.existsSync(path.join(ROOT, file)), file).toBe(true);
        expect(blobId(file).startsWith(blob), file).toBe(true);
      }
    });
  });
});
