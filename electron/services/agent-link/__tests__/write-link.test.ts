// @vitest-environment node
import { afterEach, describe, expect, it } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { removeAgentLink, writeAgentLink } from '../write-link.js';
import { LINK_FILE_NAME, parseLink } from '../link-file.js';

const KEY = '11'.repeat(32);
const OTHER_KEY = '22'.repeat(32);
const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'cv-write-link-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('writing the agent link', () => {
  it('writes the address and key into a file only this user can read, in a folder only this user can open', () => {
    const file = path.join(tempDir(), 'conduit-dev', LINK_FILE_NAME);
    writeAgentLink(file, { address: '/x/conduit.sock', key: KEY });
    expect(parseLink(fs.readFileSync(file, 'utf8'))).toEqual({ address: '/x/conduit.sock', key: KEY });
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
    expect(fs.statSync(path.dirname(file)).mode & 0o777).toBe(0o700);
  });

  it('replaces the link of an earlier start and leaves no other file behind', () => {
    const dir = tempDir();
    const file = path.join(dir, LINK_FILE_NAME);
    writeAgentLink(file, { address: '/x/conduit.sock', key: KEY });
    writeAgentLink(file, { address: '/x/conduit.sock', key: OTHER_KEY });
    expect(parseLink(fs.readFileSync(file, 'utf8'))?.key).toBe(OTHER_KEY);
    expect(fs.readdirSync(dir)).toEqual([LINK_FILE_NAME]);
  });

  it('replaces a symbolic link in its place instead of writing through it', () => {
    const dir = tempDir();
    const target = path.join(tempDir(), 'elsewhere.json');
    fs.writeFileSync(target, 'untouched');
    const file = path.join(dir, LINK_FILE_NAME);
    fs.symlinkSync(target, file);
    writeAgentLink(file, { address: '/x/conduit.sock', key: KEY });
    expect(fs.readFileSync(target, 'utf8')).toBe('untouched');
    expect(fs.lstatSync(file).isSymbolicLink()).toBe(false);
    expect(fs.statSync(file).mode & 0o777).toBe(0o600);
  });

  it('fails clearly when the folder cannot be written', () => {
    const dir = tempDir();
    fs.chmodSync(dir, 0o500);
    try {
      expect(() => writeAgentLink(path.join(dir, LINK_FILE_NAME), { address: '/x.sock', key: KEY })).toThrow(/Could not write the agent link/);
    } finally {
      fs.chmodSync(dir, 0o700);
    }
    expect(fs.readdirSync(dir)).toEqual([]);
  });

  it('removes the link when the app stops listening, and only its own', () => {
    const file = path.join(tempDir(), LINK_FILE_NAME);
    writeAgentLink(file, { address: '/x.sock', key: KEY });
    removeAgentLink(file, OTHER_KEY);
    expect(fs.existsSync(file)).toBe(true);
    removeAgentLink(file, KEY);
    expect(fs.existsSync(file)).toBe(false);
    expect(() => removeAgentLink(file, KEY)).not.toThrow();
  });

  it('leaves a link file it cannot read as a link alone', () => {
    const file = path.join(tempDir(), LINK_FILE_NAME);
    fs.writeFileSync(file, 'not a link');
    removeAgentLink(file, KEY);
    expect(fs.readFileSync(file, 'utf8')).toBe('not a link');
  });

  it('reports a link it cannot read, instead of passing over it', () => {
    const file = path.join(tempDir(), LINK_FILE_NAME);
    fs.mkdirSync(file);
    expect(() => removeAgentLink(file, KEY)).toThrow(/EISDIR/);
  });
});
