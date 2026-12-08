// @vitest-environment node
import { describe, expect, it } from 'vitest';
import path from 'node:path';
import {
  LINK_FILE_NAME,
  formatLink,
  linkFilePath,
  linkFileProblem,
  listenAddress,
  parseLink,
  windowsLocalAppData,
} from '../link-file.js';

const KEY = '11'.repeat(32);
const RANDOM = 'ef'.repeat(16);

describe('where the link file lives', () => {
  it('sits next to a Unix socket', () => {
    expect(linkFilePath('/home/sam/.local/share/conduit/conduit.sock', '/unused')).toBe(path.join('/home/sam/.local/share/conduit', LINK_FILE_NAME));
    expect(LINK_FILE_NAME).toBe('agent-link.json');
  });

  it("is in the user's local app data folder, under the pipe's own name, for a Windows pipe address", () => {
    const appData = path.join('Users', 'sam', 'AppData', 'Local');
    expect(linkFilePath('\\\\.\\pipe\\conduit-dev', appData)).toBe(path.join(appData, 'conduit-dev', LINK_FILE_NAME));
    expect(linkFilePath('\\\\.\\pipe\\conduit', appData)).toBe(path.join(appData, 'conduit', LINK_FILE_NAME));
  });

  it('refuses a pipe address whose name could leave the local app data folder', () => {
    for (const bad of ['\\\\.\\pipe\\', '\\\\.\\pipe\\..', '\\\\.\\pipe\\.', '\\\\.\\pipe\\a\\b', '\\\\.\\pipe\\a/b', '\\\\.\\pipe\\a b']) {
      expect(() => linkFilePath(bad, 'C:\\AppData')).toThrow(/not a valid Conduit pipe name/);
    }
  });

  it('takes LOCALAPPDATA, or the local app data folder under the home folder', () => {
    expect(windowsLocalAppData({ LOCALAPPDATA: 'D:\\Local' }, 'C:\\Users\\sam')).toBe('D:\\Local');
    expect(windowsLocalAppData({ LOCALAPPDATA: '' }, '/home/sam')).toBe(path.join('/home/sam', 'AppData', 'Local'));
    expect(windowsLocalAppData({}, '/home/sam')).toBe(path.join('/home/sam', 'AppData', 'Local'));
  });
});

describe('the address the app listens on', () => {
  it('is a new pipe name for each start on Windows, under the stable name', () => {
    expect(listenAddress('\\\\.\\pipe\\conduit', RANDOM)).toBe(`\\\\.\\pipe\\conduit-${RANDOM}`);
  });

  it('is the socket itself on macOS and Linux', () => {
    expect(listenAddress('/tmp/c/conduit.sock', RANDOM)).toBe('/tmp/c/conduit.sock');
  });
});

describe('the link file contents', () => {
  it('holds the address and key, and reads back', () => {
    const text = formatLink({ address: '\\\\.\\pipe\\conduit-x', key: KEY });
    expect(JSON.parse(text)).toEqual({ version: 1, address: '\\\\.\\pipe\\conduit-x', key: KEY });
    expect(parseLink(text)).toEqual({ address: '\\\\.\\pipe\\conduit-x', key: KEY });
  });

  it('is refused unless it has version 1, an address and a valid key', () => {
    expect(parseLink(JSON.stringify({ version: 2, address: '/a.sock', key: KEY }))).toBeNull();
    expect(parseLink(JSON.stringify({ address: '/a.sock', key: KEY }))).toBeNull();
    expect(parseLink(JSON.stringify({ version: 1, address: '', key: KEY }))).toBeNull();
    expect(parseLink(JSON.stringify({ version: 1, address: 7, key: KEY }))).toBeNull();
    expect(parseLink(JSON.stringify({ version: 1, address: '/a.sock', key: 'short' }))).toBeNull();
    expect(parseLink(JSON.stringify({ version: 1, address: '/a.sock' }))).toBeNull();
    expect(parseLink('{')).toBeNull();
    expect(parseLink('null')).toBeNull();
    expect(parseLink('"text"')).toBeNull();
    expect(parseLink('7')).toBeNull();
    expect(parseLink('[]')).toBeNull();
  });

  it('keeps nothing but the address and key', () => {
    expect(parseLink(JSON.stringify({ version: 1, address: '/a.sock', key: KEY, extra: 'x' }))).toEqual({ address: '/a.sock', key: KEY });
  });
});

describe('when the link file can be trusted', () => {
  const mine = { isFile: true, uid: 501, mode: 0o100600 };
  const unix = { platform: 'darwin' as NodeJS.Platform, uid: 501 };

  it('is trusted when it is a file only this user owns and can read', () => {
    expect(linkFileProblem(mine, unix)).toBeNull();
    expect(linkFileProblem({ ...mine, mode: 0o100400 }, unix)).toBeNull();
  });

  it('is refused when it is not a regular file', () => {
    expect(linkFileProblem({ ...mine, isFile: false }, unix)).toBe('is not a regular file');
    expect(linkFileProblem({ ...mine, isFile: false }, { platform: 'win32', uid: undefined })).toBe('is not a regular file');
  });

  it('is refused when another account owns it', () => {
    expect(linkFileProblem({ ...mine, uid: 502 }, unix)).toBe('belongs to another account');
    expect(linkFileProblem({ ...mine, uid: 0 }, unix)).toBe('belongs to another account');
  });

  it('is refused when other accounts can read or change it', () => {
    for (const mode of [0o100640, 0o100604, 0o100620, 0o100602, 0o100610, 0o100601, 0o100660, 0o100666]) {
      expect(linkFileProblem({ ...mine, mode }, unix)).toBe('can be read or changed by other accounts');
    }
  });

  it('is refused on macOS or Linux when the user id is unknown', () => {
    expect(linkFileProblem(mine, { platform: 'linux', uid: undefined })).toBe('belongs to another account');
  });

  it("leaves owner and mode to the user's profile folder on Windows, where they carry no meaning", () => {
    expect(linkFileProblem({ isFile: true, uid: 0, mode: 0o100666 }, { platform: 'win32', uid: undefined })).toBeNull();
  });
});
