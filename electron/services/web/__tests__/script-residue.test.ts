// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScriptResidue, webOrigin, type ResidueDeps } from '../script-residue.js';

let dir: string;
const file = () => path.join(dir, 'sites.json');
const onFile = () => JSON.parse(fs.readFileSync(file(), 'utf-8')) as string[];

/** The record with the given file contents; `done` lists each clean ('*' for every site). */
function residue(contents: string | null = '[]', more: Partial<ResidueDeps> = {}) {
  if (contents !== null) fs.writeFileSync(file(), contents);
  const done: string[] = [];
  const r = new ScriptResidue({ file, clear: async (o) => void done.push(o), clearAll: async () => void done.push('*'), ...more });
  return { r, done };
}

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-residue-'));
});

afterEach(() => {
  fs.rmSync(dir, { recursive: true, force: true });
  vi.restoreAllMocks();
});

describe('the sites an agent script ran on', () => {
  it('names a site by the origin of a web address only', () => {
    expect(webOrigin('https://router.lan:8443/login?x=1')).toBe('https://router.lan:8443');
    expect(webOrigin('http://127.0.0.1:9000/')).toBe('http://127.0.0.1:9000');
    expect(webOrigin('about:blank')).toBeNull();
    expect(webOrigin('data:text/html,hi')).toBeNull();
    expect(webOrigin('not a url')).toBeNull();
    expect(webOrigin(null)).toBeNull();
  });

  it('tells once when a site becomes held, however many of its pages run a script', () => {
    const { r } = residue();
    const heard: string[] = [];
    r.onHeld((origin) => heard.push(origin));
    r.scripted('https://a.example');
    r.scripted('https://a.example');
    expect(heard).toEqual(['https://a.example']);
  });

  it('cleans the sites on file at start, and only those', async () => {
    const { r, done } = residue(JSON.stringify(['https://a.example']));
    await r.cleanLeftOver();
    expect(done).toEqual(['https://a.example']);
    expect(onFile()).toEqual([]);
    expect(r.held('https://b.example')).toBe(false);
  });

  it.each([
    ['missing', null],
    ['torn by a crash', '["https://a.exa'],
    ['not a list of origins', JSON.stringify(['https://a.example', 'https://b.example/path'])],
  ])('cleans every site at start when the record is %s, holding every site until then', async (_why, contents) => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { r, done } = residue(contents);
    expect(r.held('https://any.example')).toBe(true);
    await r.cleanLeftOver();
    expect(done).toEqual(['*']);
    expect(r.held('https://any.example')).toBe(false);
    expect(onFile()).toEqual([]);
  });

  it('keeps every site held when the clean of every site fails, and tries again at the next start', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const { r } = residue(null, { clearAll: async () => { throw new Error('storage busy'); } });
    await r.cleanLeftOver();
    expect(r.held('https://any.example')).toBe(true);
    expect(fs.existsSync(file())).toBe(false);
  });

  it('runs no script whose site could not be put on file, and remembers nothing of it', () => {
    const { r } = residue();
    expect(r.held('https://a.example')).toBe(false);
    fs.rmSync(dir, { recursive: true, force: true });
    expect(() => r.scripted('https://a.example')).toThrow();
    expect(r.held('https://a.example')).toBe(false);
    fs.mkdirSync(dir);
    r.scripted('https://a.example');
    expect(onFile()).toEqual(['https://a.example']);
  });

  it('writes the record whole: through a temporary file renamed over it', () => {
    const { r } = residue();
    const renames = vi.spyOn(fs, 'renameSync');
    r.scripted('https://a.example');
    expect(renames).toHaveBeenCalledWith(`${file()}.tmp`, file());
    expect(fs.existsSync(`${file()}.tmp`)).toBe(false);
  });

  it('keeps a site held while a page that ran a script on it opens again during its cleaning', async () => {
    let finish!: () => void;
    const { r } = residue('[]', { clear: () => new Promise<void>((resolve) => { finish = resolve; }) });
    r.scripted('https://a.example');
    r.pageGone('https://a.example');
    r.scripted('https://a.example');
    finish();
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(r.held('https://a.example')).toBe(true);
    expect(onFile()).toEqual(['https://a.example']);
  });
});
