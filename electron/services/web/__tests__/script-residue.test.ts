// @vitest-environment node
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ScriptResidue, webOrigin } from '../script-residue.js';

let dir: string;
const file = () => path.join(dir, 'sites.json');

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
    const heard: string[] = [];
    const residue = new ScriptResidue({ file, clear: async () => undefined });
    residue.onHeld((origin) => heard.push(origin));
    residue.scripted('https://a.example');
    residue.scripted('https://a.example');
    expect(heard).toEqual(['https://a.example']);
  });

  it('reads only well-formed origins from the file, and a file it cannot read holds none', async () => {
    fs.writeFileSync(file(), JSON.stringify(['https://a.example', 'https://b.example/path', 7, 'javascript:alert(1)']));
    const cleaned: string[] = [];
    await new ScriptResidue({ file, clear: async (o) => void cleaned.push(o) }).cleanLeftOver();
    expect(cleaned).toEqual(['https://a.example']);

    fs.writeFileSync(file(), '{not json');
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(new ScriptResidue({ file, clear: async () => undefined }).held('https://a.example')).toBe(false);
  });

  it('keeps a site held while a page that ran a script on it opens again during its cleaning', async () => {
    let finish!: () => void;
    const residue = new ScriptResidue({ file, clear: () => new Promise<void>((resolve) => { finish = resolve; }) });
    residue.scripted('https://a.example');
    residue.pageGone('https://a.example');
    residue.scripted('https://a.example');
    finish();
    await new Promise((r) => setTimeout(r, 0));
    expect(residue.held('https://a.example')).toBe(true);
    expect(JSON.parse(fs.readFileSync(file(), 'utf-8'))).toEqual(['https://a.example']);
  });
});
