// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readAgentLink } from '../read-link.js';
import { formatLink, LINK_FILE_NAME } from '../link-file.js';

const KEY = '11'.repeat(32);
const dirs: string[] = [];
const me = { platform: process.platform, uid: process.getuid?.(), env: {}, home: os.homedir() };

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-link-'));
  dirs.push(dir);
  return dir;
}

function writeLink(dir: string, text: string, mode = 0o600): string {
  const file = path.join(dir, LINK_FILE_NAME);
  fs.writeFileSync(file, text, { mode });
  fs.chmodSync(file, mode);
  return file;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

/** The message of the Error `fn` throws; fails the test when it returns or throws anything else. */
function failureOf(fn: () => unknown): string {
  try {
    fn();
  } catch (e) {
    expect(e).toBeInstanceOf(Error);
    return (e as Error).message;
  }
  throw new Error('expected a failure');
}

describe('reading the agent link', () => {
  it('reads the address and key the app left next to its socket', () => {
    const dir = tempDir();
    const socket = path.join(dir, 'conduit.sock');
    writeLink(dir, formatLink({ address: socket, key: KEY }));
    expect(readAgentLink(socket, me)).toEqual({ address: socket, key: KEY });
  });

  it('says the app is not running when there is no link file', () => {
    const socket = path.join(tempDir(), 'conduit.sock');
    expect(failureOf(() => readAgentLink(socket, me))).toMatch('Conduit app is not running');
  });

  it('refuses a link file other accounts can read', () => {
    const dir = tempDir();
    const socket = path.join(dir, 'conduit.sock');
    writeLink(dir, formatLink({ address: socket, key: KEY }), 0o644);
    expect(failureOf(() => readAgentLink(socket, me))).toMatch(/can be read or changed by other accounts.*only uses a link file private to this user/);
  });

  it('refuses a link file owned by another account', () => {
    const dir = tempDir();
    const socket = path.join(dir, 'conduit.sock');
    writeLink(dir, formatLink({ address: socket, key: KEY }));
    expect(failureOf(() => readAgentLink(socket, { ...me, uid: (me.uid ?? 0) + 1 }))).toMatch(/belongs to another account/);
  });

  it('refuses a link that is a symbolic link', () => {
    const dir = tempDir();
    const elsewhere = tempDir();
    const target = writeLink(elsewhere, formatLink({ address: '/x.sock', key: KEY }));
    fs.symlinkSync(target, path.join(dir, LINK_FILE_NAME));
    expect(failureOf(() => readAgentLink(path.join(dir, 'conduit.sock'), me))).toMatch(/is not a regular file/);
  });

  it('refuses a folder where the link file should be', () => {
    const dir = tempDir();
    fs.mkdirSync(path.join(dir, LINK_FILE_NAME), { mode: 0o700 });
    expect(failureOf(() => readAgentLink(path.join(dir, 'conduit.sock'), me))).toMatch(/is not a regular file/);
  });

  it('refuses a named pipe where the link file should be, without waiting on it', () => {
    const dir = tempDir();
    execFileSync('mkfifo', ['-m', '600', path.join(dir, LINK_FILE_NAME)]);
    expect(failureOf(() => readAgentLink(path.join(dir, 'conduit.sock'), me))).toMatch(/is not a regular file/);
  });

  it('fails clearly when the link file cannot be read', () => {
    const dir = tempDir();
    writeLink(dir, formatLink({ address: '/x.sock', key: KEY }), 0o000);
    expect(failureOf(() => readAgentLink(path.join(dir, 'conduit.sock'), me))).toMatch(/Could not read the Conduit link file/);
  });

  it('fails clearly when the link file is not valid', () => {
    const dir = tempDir();
    writeLink(dir, '{"version":1}');
    expect(failureOf(() => readAgentLink(path.join(dir, 'conduit.sock'), me))).toMatch(/is not a valid Conduit link file/);
  });

  it("on Windows follows an older pipe address to the app's current pipe in the user's local app data folder", () => {
    const appData = tempDir();
    fs.mkdirSync(path.join(appData, 'conduit-dev'));
    writeLink(path.join(appData, 'conduit-dev'), formatLink({ address: '\\\\.\\pipe\\conduit-dev-0f0f', key: KEY }));
    const windows = { platform: 'win32' as NodeJS.Platform, uid: undefined, env: { LOCALAPPDATA: appData }, home: '/nowhere' };
    expect(readAgentLink('\\\\.\\pipe\\conduit-dev', windows)).toEqual({ address: '\\\\.\\pipe\\conduit-dev-0f0f', key: KEY });
    expect(failureOf(() => readAgentLink('\\\\.\\pipe\\conduit', windows))).toMatch('Conduit app is not running');
  });
});
