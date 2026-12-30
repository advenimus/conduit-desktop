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

import { ipcMain } from 'electron';
import { readSettings, updateRecentVaults, writeSettings } from '../settings.js';
import { readAll, registerUiStateHandlers, saveValue, writeAll } from '../ui-state.js';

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

describe('a ui-state.json that is damaged', () => {
  const FILE = 'ui-state.json';
  const COPY = `${FILE}.damaged`;
  const DAMAGED = '{"vault-panel":{"addressOnRight":fal';

  function handler(channel: string) {
    registerUiStateHandlers();
    const found = vi.mocked(ipcMain.handle).mock.calls.filter(([name]) => name === channel).pop();
    return found![1] as (event: unknown, args: object) => Promise<unknown>;
  }

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it.each([DAMAGED, '', '[]', 'null'])('is not taken for one without a choice: %j', async (text) => {
    fs.writeFileSync(inData(FILE), text);
    await expect(handler('ui_state_get')({}, { key: 'vault-panel' })).rejects.toThrow();
  });

  it('answers null for a value that was never saved, and when there is no file yet', async () => {
    const get = handler('ui_state_get');
    expect(await get({}, { key: 'vault-panel' })).toBeNull();
    saveValue('other', 1);
    expect(await get({}, { key: 'vault-panel' })).toBeNull();
  });

  it('is kept beside the new one when something is saved', () => {
    fs.writeFileSync(inData(FILE), DAMAGED);
    saveValue('window-bounds', { width: 900 });
    expect(readAll()).toEqual({ 'window-bounds': { width: 900 } });
    expect(fs.readFileSync(inData(COPY), 'utf-8')).toBe(DAMAGED);
    saveValue('favorites-filter', true);
    expect(readAll()).toEqual({ 'window-bounds': { width: 900 }, 'favorites-filter': true });
  });

  it('is not written over when no copy of it can be made', () => {
    fs.writeFileSync(inData(FILE), DAMAGED);
    vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw failure('EACCES');
    });
    expect(() => saveValue('favorites-filter', true)).toThrow('EACCES');
    expect(fs.readFileSync(inData(FILE), 'utf-8')).toBe(DAMAGED);
  });
});

describe('a settings.json that is damaged', () => {
  const FILE = 'settings.json';
  const COPY = `${FILE}.damaged`;
  const DAMAGED = '{"theme":"dark","icon_pack":"tabler","session_defaults_terminal":{"fontFam';

  beforeEach(() => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
  });

  it.each([DAMAGED, '', '[]', 'null'])('is kept beside the new one when something is saved: %j', (text) => {
    fs.writeFileSync(inData(FILE), text);
    updateRecentVaults('/vaults/work.conduit');
    expect(fs.readFileSync(inData(COPY), 'utf-8')).toBe(text);
    expect(readSettings().recent_vaults).toEqual(['/vaults/work.conduit']);
    writeSettings({ ...readSettings(), theme: 'light' });
    expect(fs.readFileSync(inData(COPY), 'utf-8')).toBe(text);
  });

  it('is not written over when no copy of it can be made', () => {
    fs.writeFileSync(inData(FILE), DAMAGED);
    vi.spyOn(fs, 'copyFileSync').mockImplementation(() => {
      throw failure('EACCES');
    });
    expect(() => updateRecentVaults('/vaults/work.conduit')).toThrow('EACCES');
    expect(fs.readFileSync(inData(FILE), 'utf-8')).toBe(DAMAGED);
  });

  it('gets no copy when it is whole, or when there is none yet', () => {
    updateRecentVaults('/vaults/work.conduit');
    updateRecentVaults('/vaults/home.conduit');
    expect(fs.readdirSync(dataDir.current)).toEqual([FILE]);
  });
});
