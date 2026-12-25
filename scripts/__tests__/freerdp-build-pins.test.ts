// @vitest-environment node
// The RDP helper is built from source. Every source archive is checked against a pinned SHA-256 before
// it is unpacked, and the FreeRDP version never falls below the first release with the client-side
// memory fixes. OpenSSL stays on a long-term support line and never looks for its settings in a folder
// that a normal user could create.
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const here = path.dirname(new URL(import.meta.url).pathname);
const helper = path.join(here, '..', '..', 'freerdp-helper');
const sh = fs.readFileSync(path.join(helper, 'build-freerdp.sh'), 'utf-8');
const ps1 = fs.readFileSync(path.join(helper, 'scripts', 'build-windows.ps1'), 'utf-8');

const MIN_FREERDP = [3, 21, 0];
const OPENSSL_LTS_LINE = '3.5';
const SHA256 = /^[0-9a-f]{64}$/;

const version = (text: string) => {
  const match = text.match(/^\$?FREERDP_VERSION\s*=\s*"(\d+)\.(\d+)\.(\d+)"/m);
  if (!match) throw new Error('FREERDP_VERSION not found');
  return match.slice(1).map(Number);
};
const assigned = (text: string, name: string) =>
  text.match(new RegExp(`^\\$?${name}\\s*=\\s*"([^"]*)"`, 'm'))?.[1];

const shellDownloads = [...sh.matchAll(/^\s*download_extract\s*\\?\s*\n?\s*"([^"]+)"\s*\\?\s*\n?\s*"([^"]+)"(?:\s*\\?\s*\n?\s*"?\$\{?([A-Z0-9_]+)\}?"?)?/gm)].map(
  (m) => ({ url: m[1], hashVar: m[3] }),
);
const powershellDownloads = [...ps1.matchAll(/Invoke-WebRequest[^\n]*\n([\s\S]*?)(?=\n\s*New-Item)/g)].map((m) => ({
  check: m[1].match(/Assert-Sha256\s+\$tarball\s+\$([A-Z0-9_]+)/)?.[1],
}));

describe('FreeRDP helper source builds', () => {
  it('finds every download in both scripts', () => {
    expect(shellDownloads).toHaveLength(3);
    expect(powershellDownloads).toHaveLength(3);
  });

  it('checks each Unix download against a pinned SHA-256', () => {
    for (const { url, hashVar } of shellDownloads) {
      expect(hashVar, url).toBeTruthy();
      expect(assigned(sh, hashVar!), `${url} pin`).toMatch(SHA256);
    }
  });

  it('checks each Windows download against a pinned SHA-256', () => {
    for (const { check } of powershellDownloads) {
      expect(check).toBeTruthy();
      expect(assigned(ps1, check!), `${check} pin`).toMatch(SHA256);
    }
  });

  it('stops the Windows build when an archive does not match its pin', () => {
    expect(ps1).toMatch(/function Assert-Sha256[\s\S]*?Get-FileHash[\s\S]*?exit 1/);
  });

  describe('download_extract', () => {
    const functions = sh.match(/^sha256_of\(\) \{[\s\S]*?^download_extract\(\) \{[\s\S]*?^\}/m)?.[0];
    const archive = 'archive contents';
    const digest = createHash('sha256').update(archive).digest('hex');

    const run = (expected: string) => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'freerdp-pin-'));
      try {
        const script = [
          'set -e',
          `DEPS_DIR="${dir}"`,
          `curl() { printf '%s' '${archive}' > "$4"; }`,
          `tar() { echo unpacked > "${dir}/unpacked"; }`,
          functions,
          `download_extract "https://example.invalid/src.tar.gz" "${dir}/src" "${expected}"`,
        ].join('\n');
        const result = spawnSync('bash', ['-c', script], { encoding: 'utf-8' });
        return { status: result.status, output: result.stdout, unpacked: fs.existsSync(path.join(dir, 'unpacked')) };
      } finally {
        fs.rmSync(dir, { recursive: true, force: true });
      }
    };

    it('unpacks an archive that matches its pin', () => {
      expect(functions).toBeTruthy();
      expect(run(digest)).toMatchObject({ status: 0, unpacked: true });
    });

    it('stops the build and unpacks nothing when an archive does not match its pin', () => {
      const result = run('0'.repeat(64));
      expect(result.status).toBe(1);
      expect(result.unpacked).toBe(false);
      expect(result.output).toContain('expected');
    });
  });

  it('builds the same FreeRDP and OpenSSL, with the same archives, on every platform', () => {
    expect(version(ps1)).toEqual(version(sh));
    expect(assigned(ps1, 'OPENSSL_VERSION')).toBe(assigned(sh, 'OPENSSL_VERSION'));
    expect(assigned(ps1, 'FREERDP_SHA256')).toBe(assigned(sh, 'FREERDP_SHA256'));
    expect(assigned(ps1, 'OPENSSL_SHA256')).toBe(assigned(sh, 'OPENSSL_SHA256'));
  });

  it('builds OpenSSL from the long-term support line', () => {
    expect(assigned(sh, 'OPENSSL_VERSION')?.split('.').slice(0, 2).join('.')).toBe(OPENSSL_LTS_LINE);
  });

  describe("OpenSSL's settings folder", () => {
    it('is one only an administrator can create on macOS and Linux, and is checked in the built library', () => {
      expect(sh.match(/OPENSSL_SETTINGS_DIR="([^"]+)"/g)).toEqual([
        'OPENSSL_SETTINGS_DIR="/Library/Conduit/ssl"',
        'OPENSSL_SETTINGS_DIR="/etc/conduit/ssl"',
      ]);
      expect(sh).toContain('--openssldir="$OPENSSL_SETTINGS_DIR"');
      expect(sh).toMatch(/openssl" version -d/);
    });

    it('comes from the registry on Windows, and is checked in the built library', () => {
      expect(assigned(ps1, 'OPENSSL_REGISTRY_CONTEXT')).toBe('Conduit');
      expect(ps1).toContain('"-DOSSL_WINCTX=$OPENSSL_REGISTRY_CONTEXT"');
      expect(ps1).not.toContain('--openssldir');
      expect(ps1).toMatch(/openssl\.exe"\) version -d -e -m/);
    });
  });

  it('builds a FreeRDP release that has the client-side memory fixes', () => {
    const [major, minor, patch] = version(sh);
    const [wantMajor, wantMinor, wantPatch] = MIN_FREERDP;
    const atLeast =
      major !== wantMajor ? major > wantMajor : minor !== wantMinor ? minor > wantMinor : patch >= wantPatch;
    expect(atLeast).toBe(true);
  });
});
