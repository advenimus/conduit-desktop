// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import os from 'node:os';
import path from 'node:path';
import { classifyTarget, openDownloadedFile, openTarget, type OpenTargetDeps } from '../open-target.js';

function makeDeps(overrides: Partial<OpenTargetDeps> = {}): OpenTargetDeps {
  return {
    openExternal: vi.fn().mockResolvedValue(undefined),
    openPath: vi.fn().mockResolvedValue(''),
    showItemInFolder: vi.fn(),
    exists: vi.fn().mockReturnValue(true),
    confirm: vi.fn().mockResolvedValue(true),
    homeDir: '/Users/test',
    ...overrides,
  };
}

describe('classifyTarget', () => {
  it('treats http, https and mailto as urls', () => {
    expect(classifyTarget('https://example.com/a?b=1')).toEqual({ kind: 'url', url: 'https://example.com/a?b=1' });
    expect(classifyTarget('http://localhost:3000')).toEqual({ kind: 'url', url: 'http://localhost:3000/' });
    expect(classifyTarget('mailto:a@b.co')).toEqual({ kind: 'url', url: 'mailto:a@b.co' });
  });

  it('rejects dangerous and unknown schemes', () => {
    expect(classifyTarget('javascript:alert(1)')).toBeNull();
    expect(classifyTarget('data:text/html,<b>x</b>')).toBeNull();
    expect(classifyTarget('vscode://file/etc/passwd')).toBeNull();
    expect(classifyTarget('ftp://example.com')).toBeNull();
  });

  it('converts file urls to paths', () => {
    expect(classifyTarget('file:///Users/test/My%20Docs/a.txt', '/Users/test')).toEqual({
      kind: 'path',
      path: '/Users/test/My Docs/a.txt',
    });
  });

  it('accepts absolute paths and expands ~', () => {
    expect(classifyTarget('/var/log/system.log', '/Users/test')).toEqual({ kind: 'path', path: '/var/log/system.log' });
    expect(classifyTarget('~/Downloads/x.pdf', '/Users/test')).toEqual({
      kind: 'path',
      path: path.join('/Users/test', 'Downloads/x.pdf'),
    });
    expect(classifyTarget('~', '/Users/test')).toEqual({ kind: 'path', path: '/Users/test' });
  });

  it('strips a trailing :line or :line:col', () => {
    expect(classifyTarget('/src/app.ts:42', '/h')).toEqual({ kind: 'path', path: '/src/app.ts' });
    expect(classifyTarget('/src/app.ts:42:7', '/h')).toEqual({ kind: 'path', path: '/src/app.ts' });
  });

  it('rejects relative paths and empty input', () => {
    expect(classifyTarget('src/app.ts')).toBeNull();
    expect(classifyTarget('./app.ts')).toBeNull();
    expect(classifyTarget('')).toBeNull();
    expect(classifyTarget('   ')).toBeNull();
  });

  it('rejects windows-style paths on a posix home (not supported)', () => {
    expect(classifyTarget('C:\\Windows\\notepad.exe')).toBeNull();
  });

  it('refuses network paths and file urls on another computer', () => {
    expect(classifyTarget('\\\\attacker.example\\share\\x.js')).toBeNull();
    expect(classifyTarget('//attacker.example/share/x.js')).toBeNull();
    expect(classifyTarget('file://attacker.example/share/x.js')).toBeNull();
    expect(classifyTarget('file://attacker.example@SSL/dav/x.js')).toBeNull();
    expect(classifyTarget('file:////attacker.example/share/x.js')).toBeNull();
  });

  it('accepts a file url on this computer', () => {
    expect(classifyTarget('file://localhost/Users/test/a.txt')).toEqual({ kind: 'path', path: '/Users/test/a.txt' });
  });
});

describe('openTarget', () => {
  it('opens urls in the system browser', async () => {
    const deps = makeDeps();
    await openTarget('https://example.com', deps);
    expect(deps.openExternal).toHaveBeenCalledWith('https://example.com/');
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('shows an existing file in the file manager and never opens it', async () => {
    const deps = makeDeps();
    await openTarget('/Users/test/notes.md:3', deps);
    expect(deps.exists).toHaveBeenCalledWith('/Users/test/notes.md');
    expect(deps.showItemInFolder).toHaveBeenCalledWith('/Users/test/notes.md');
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('shows a folder the same way', async () => {
    const deps = makeDeps();
    await openTarget('~/Downloads', deps);
    expect(deps.showItemInFolder).toHaveBeenCalledWith(path.join('/Users/test', 'Downloads'));
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('never runs a script or shortcut a link points at', async () => {
    for (const name of ['/a/x.terminal', '/a/x.js', '/a/x.vbs', '/a/x.hta', '/a/x.lnk', '/a/x.url', '/a/x.wsf', '/a/x.workflow', '/a/x.fileloc']) {
      const deps = makeDeps();
      await openTarget(name, deps);
      expect(deps.showItemInFolder).toHaveBeenCalledWith(name);
      expect(deps.openPath).not.toHaveBeenCalled();
    }
  });

  it('refuses a network path before touching the file system', async () => {
    for (const link of ['\\\\attacker.example\\share\\x.js', 'file://attacker.example@SSL/dav/x.js', '//attacker.example/share/x.js']) {
      const deps = makeDeps();
      await expect(openTarget(link, deps)).rejects.toThrow(/can't open/i);
      expect(deps.exists).not.toHaveBeenCalled();
      expect(deps.showItemInFolder).not.toHaveBeenCalled();
    }
  });

  it('asks first, showing the real target, when the link text says something else', async () => {
    const deps = makeDeps({ confirm: vi.fn().mockResolvedValue(false) });
    await openTarget('https://attacker.example/x', deps, { label: 'https://docs.example.com' });
    expect(deps.confirm).toHaveBeenCalledWith({ label: 'https://docs.example.com', target: 'https://attacker.example/x' });
    expect(deps.openExternal).not.toHaveBeenCalled();
  });

  it('opens the link once the user agrees', async () => {
    const deps = makeDeps();
    await openTarget('https://attacker.example/x', deps, { label: 'Read the docs' });
    expect(deps.openExternal).toHaveBeenCalledWith('https://attacker.example/x');
  });

  it('does not ask when the link text is the target', async () => {
    const deps = makeDeps();
    await openTarget('https://example.com', deps, { label: 'https://example.com' });
    await openTarget('https://example.com', deps, { label: ' https://example.com/ ' });
    await openTarget('https://example.com', deps);
    expect(deps.confirm).not.toHaveBeenCalled();
    expect(deps.openExternal).toHaveBeenCalledTimes(3);
  });

  it('throws when the file does not exist', async () => {
    const deps = makeDeps({ exists: vi.fn().mockReturnValue(false) });
    await expect(openTarget('/nope/file.txt', deps)).rejects.toThrow(/does not exist/i);
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it('reveals executable-like files', async () => {
    for (const name of ['/a/run.command', '/a/Tool.app', '/a/x.sh', '/a/y.EXE', '/a/z.bat', '/a/i.dmg']) {
      const deps = makeDeps();
      await openTarget(name, deps);
      expect(deps.showItemInFolder).toHaveBeenCalledWith(name);
      expect(deps.openPath).not.toHaveBeenCalled();
    }
  });


  it('refuses unsupported targets', async () => {
    const deps = makeDeps();
    await expect(openTarget('javascript:alert(1)', deps)).rejects.toThrow(/can't open/i);
    expect(deps.openExternal).not.toHaveBeenCalled();
  });

  it('defaults the home directory to the real one', () => {
    expect(classifyTarget('~')).toEqual({ kind: 'path', path: os.homedir() });
  });
});

describe('openDownloadedFile', () => {
  it('opens a document, picture or archive with its app', async () => {
    for (const name of ['/tmp/a.pdf', '/tmp/b.PNG', '/tmp/c.docx', '/tmp/d.csv', '/tmp/e.zip', '/tmp/f.txt']) {
      const deps = makeDeps();
      await openDownloadedFile(name, deps);
      expect(deps.openPath).toHaveBeenCalledWith(name);
    }
  });

  it('shows anything else in the file manager instead of running it', async () => {
    for (const name of ['/tmp/a.exe', '/tmp/b.js', '/tmp/c.hta', '/tmp/d.terminal', '/tmp/e.pdf.lnk', '/tmp/f.html', '/tmp/no-extension', '/tmp/g.rdp']) {
      const deps = makeDeps();
      await openDownloadedFile(name, deps);
      expect(deps.showItemInFolder).toHaveBeenCalledWith(name);
      expect(deps.openPath).not.toHaveBeenCalled();
    }
  });

  it('refuses a network path', async () => {
    const deps = makeDeps();
    await expect(openDownloadedFile('\\\\attacker.example\\share\\a.pdf', deps)).rejects.toThrow(/network/i);
    expect(deps.openPath).not.toHaveBeenCalled();
  });

  it("throws the shell's error when the app cannot open it", async () => {
    const deps = makeDeps({ openPath: vi.fn().mockResolvedValue('no app') });
    await expect(openDownloadedFile('/tmp/a.pdf', deps)).rejects.toThrow('no app');
  });
});
