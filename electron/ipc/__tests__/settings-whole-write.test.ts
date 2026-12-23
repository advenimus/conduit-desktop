// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const dataDir = vi.hoisted(() => ({ current: '' }));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-whole-write-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ approvalQueue: { denyFromOutside: vi.fn() }, getMainWindow: () => null }) },
}));
vi.mock('../../services/local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../../services/env-config.js', () => ({ getDataDir: () => dataDir.current }));

import { readSettings, writeSettings } from '../settings.js';
import { readAll, writeAll } from '../ui-state.js';

const inData = (name: string) => path.join(dataDir.current, name);
const failure = (code: string) => Object.assign(new Error(code), { code });

/** The disk fills up, or the computer stops, with half of the text written. */
function writesStopHalfway() {
  const real = fs.writeFileSync;
  vi.spyOn(fs, 'writeFileSync').mockImplementation((target, text) => {
    real(target, String(text).slice(0, String(text).length / 2));
    throw failure('ENOSPC');
  });
}

const FILES = [
  { name: 'settings.json', save: (theme: string) => writeSettings({ ...readSettings(), theme }), read: () => readSettings().theme },
  { name: 'ui-state.json', save: (theme: string) => writeAll({ theme }), read: () => readAll().theme },
];

beforeEach(() => {
  dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-whole-write-'));
});

afterEach(() => {
  vi.restoreAllMocks();
  fs.rmSync(dataDir.current, { recursive: true, force: true });
});

describe.each(FILES)('$name', ({ name, save, read }) => {
  it('still holds the old values when a save fails halfway, and nothing is left beside it', () => {
    save('dark');
    writesStopHalfway();
    expect(() => save('light')).toThrow('ENOSPC');
    vi.restoreAllMocks();
    expect(read()).toBe('dark');
    expect(fs.readdirSync(dataDir.current)).toEqual([name]);
  });

  it.skipIf(process.platform === 'win32')('keeps the rights the user gave it, and gets the usual ones when it is new', () => {
    fs.writeFileSync(inData('any-new-file'), '');
    const usual = fs.statSync(inData('any-new-file')).mode;
    save('dark');
    expect(fs.statSync(inData(name)).mode).toBe(usual);
    fs.chmodSync(inData(name), 0o664);
    save('light');
    expect(fs.statSync(inData(name)).mode & 0o777).toBe(0o664);
  });

  it('is left alone when the user write-protected it', () => {
    save('dark');
    fs.chmodSync(inData(name), 0o444);
    expect(() => save('light')).toThrow(/EACCES|EPERM/);
    expect(read()).toBe('dark');
  });

  it.skipIf(process.platform === 'win32')('stays a link when the user keeps the file elsewhere', () => {
    fs.mkdirSync(inData('elsewhere'));
    fs.writeFileSync(inData('elsewhere/kept.json'), '{}');
    fs.symlinkSync(inData('elsewhere/kept.json'), inData(name));
    save('light');
    expect(fs.lstatSync(inData(name)).isSymbolicLink()).toBe(true);
    expect(JSON.parse(fs.readFileSync(inData('elsewhere/kept.json'), 'utf-8'))).toMatchObject({ theme: 'light' });
  });

  it('is still saved on Windows while another program has it open, which refuses the swap', () => {
    save('dark');
    vi.spyOn(fs, 'renameSync').mockImplementation(() => {
      throw failure('EPERM');
    });
    save('light');
    expect(read()).toBe('light');
    expect(fs.readdirSync(dataDir.current)).toEqual([name]);
  });
});
