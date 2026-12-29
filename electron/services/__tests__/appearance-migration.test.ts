// @vitest-environment node
import { afterEach, beforeEach, describe, expect, it, vi, type MockInstance } from 'vitest';
import fc from 'fast-check';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APPEARANCE_MIGRATION_TABLE, applyAppearanceMigration, migrateAppearance } from '../appearance-migration.js';

const dataDir = vi.hoisted(() => ({ current: '' }));

vi.mock('electron', () => ({
  ipcMain: { handle: vi.fn() },
  app: { getVersion: () => '0.0.0-test', getPath: () => '/tmp/conduit-appearance-test', relaunch: vi.fn(), quit: vi.fn() },
  dialog: { showOpenDialog: vi.fn() },
  shell: { openExternal: vi.fn() },
  nativeTheme: { shouldUseDarkColors: true },
}));
vi.mock('../state.js', () => ({ AppState: { getInstance: vi.fn() } }));
vi.mock('../local-network.js', () => ({ getLocalNetworkStatus: vi.fn() }));
vi.mock('../env-config.js', () => ({ getDataDir: () => dataDir.current }));

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
const RETIRED_KEYS = ['platform_theme', 'ui_density', 'title_bar_style'];

describe('migrateAppearance (main process, spec 6.3)', () => {
  const rows: Array<[string, Record<string, unknown>, string, string]> = [
    ['untouched default', { platform_theme: 'default', color_scheme: 'ocean' }, 'modern', 'phosphor'],
    ['no appearance keys', {}, 'modern', 'phosphor'],
    ['default + ember', { platform_theme: 'default', color_scheme: 'ember' }, 'ember', 'phosphor'],
    ['macos + macos-blue', { platform_theme: 'macos', color_scheme: 'macos-blue' }, 'modern', 'phosphor'],
    ['macos + macos-graphite', { platform_theme: 'macos', color_scheme: 'macos-graphite' }, 'modern', 'phosphor'],
    ['windows + win-blue', { platform_theme: 'windows', color_scheme: 'win-blue' }, 'modern', 'fluent'],
    ['windows + win-sun-valley', { platform_theme: 'windows', color_scheme: 'win-sun-valley' }, 'modern', 'fluent'],
    ['ubuntu + ubuntu-yaru', { platform_theme: 'ubuntu', color_scheme: 'ubuntu-yaru' }, 'ember', 'tabler'],
    ['ubuntu + ubuntu-gnome', { platform_theme: 'ubuntu', color_scheme: 'ubuntu-gnome' }, 'modern', 'tabler'],
    ['macos keeps ocean', { platform_theme: 'macos', color_scheme: 'ocean' }, 'ocean', 'phosphor'],
    ['ubuntu keeps rose', { platform_theme: 'ubuntu', color_scheme: 'rose' }, 'rose', 'tabler'],
    ['windows + a stale macOS scheme', { platform_theme: 'windows', color_scheme: 'macos-blue' }, 'modern', 'fluent'],
    ['null platform counts as default', { platform_theme: null, color_scheme: 'ocean' }, 'modern', 'phosphor'],
  ];

  it.each(rows)('%s', (_label, raw, scheme, pack) => {
    const { values, changed } = migrateAppearance(raw);
    expect(values).toEqual({ appearance_version: 3, color_scheme: scheme, icon_pack: pack, theme: 'system' });
    expect(changed).toBe(true);
  });

  it('reads the raw values: a legacy file migrates even though the defaults hold the current appearance_version', () => {
    const merged = { appearance_version: 3, color_scheme: 'modern', icon_pack: 'phosphor', platform_theme: 'windows' };
    const raw = { platform_theme: 'windows', color_scheme: 'win-blue' };
    expect(migrateAppearance(raw).values.icon_pack).toBe('fluent');
    expect(migrateAppearance(merged).values.icon_pack).toBe('phosphor');
  });

  it('version 3 validates only and reports no change when everything is valid and no retired key is left', () => {
    const raw = { appearance_version: 3, color_scheme: 'ocean', icon_pack: 'tabler', theme: 'dark' };
    expect(migrateAppearance(raw)).toEqual({ values: raw, changed: false });
    expect(migrateAppearance({ ...raw, color_scheme: 'sepia', theme: 'dim' }).values).toMatchObject({ color_scheme: 'modern', theme: 'system' });
    for (const key of RETIRED_KEYS) expect(migrateAppearance({ ...raw, [key]: 'x' }).changed, key).toBe(true);
  });

  it('version 2 with codicons, ui_density and title_bar_style (a wave-1 development profile): the default pack, retired keys go (D-14)', () => {
    const raw = { appearance_version: 2, icon_pack: 'codicons', ui_density: 'compact', title_bar_style: 'native', color_scheme: 'rose', theme: 'dark' };
    const { values, changed } = migrateAppearance(raw);
    expect(values).toEqual({ appearance_version: 3, color_scheme: 'rose', icon_pack: 'phosphor', theme: 'dark' });
    expect(changed).toBe(true);
    expect(applyAppearanceMigration(raw, values)).toEqual({ appearance_version: 3, color_scheme: 'rose', icon_pack: 'phosphor', theme: 'dark' });
  });

  it('version 2 with Lucide, the old default, becomes version 3 with Phosphor and keeps the rest', () => {
    const raw = { appearance_version: 2, icon_pack: 'lucide', color_scheme: 'rose', theme: 'dark' };
    expect(migrateAppearance(raw)).toEqual({ values: { ...raw, appearance_version: 3, icon_pack: 'phosphor' }, changed: true });
  });

  it.each(['phosphor', 'hugeicons', 'material', 'fluent', 'tabler'])('version 2 with %s keeps it', (icon_pack) => {
    const raw = { appearance_version: 2, icon_pack, color_scheme: 'modern', theme: 'system' };
    expect(migrateAppearance(raw).values).toEqual({ ...raw, appearance_version: 3 });
  });

  it('version 3 with Lucide was picked after the update and stays', () => {
    const raw = { appearance_version: 3, icon_pack: 'lucide', color_scheme: 'modern', theme: 'system' };
    expect(migrateAppearance(raw)).toEqual({ values: raw, changed: false });
  });

  it('Lucide written by hand without a version stays: no release ever saved a pack without one', () => {
    expect(migrateAppearance({ icon_pack: 'lucide' }).values).toMatchObject({ appearance_version: 3, icon_pack: 'lucide' });
  });

  it('version 2 with a retired scheme (a released build wrote it after a downgrade) maps it (rule 2)', () => {
    expect(migrateAppearance({ appearance_version: 2, color_scheme: 'ubuntu-yaru', icon_pack: 'fluent', theme: 'light' }).values).toEqual({
      appearance_version: 3,
      color_scheme: 'ember',
      icon_pack: 'fluent',
      theme: 'light',
    });
  });

  it('an invalid theme becomes system in both branches (rule 4)', () => {
    expect(migrateAppearance({ theme: 'bogus', platform_theme: 'windows', color_scheme: 'win-blue' }).values).toMatchObject({ theme: 'system', icon_pack: 'fluent' });
    expect(migrateAppearance({ appearance_version: 2, color_scheme: 'ocean', icon_pack: 'tabler', theme: 'bogus' })).toMatchObject({
      values: { theme: 'system' },
      changed: true,
    });
  });

  it('keeps a newer appearance_version (a later build wrote it), validates it and reports no change when valid (rule 5)', () => {
    const raw = { appearance_version: 4, color_scheme: 'ember', icon_pack: 'hugeicons', theme: 'system' };
    expect(migrateAppearance(raw)).toEqual({ values: raw, changed: false });
    expect(migrateAppearance({ ...raw, icon_pack: 'codicons' }).values).toMatchObject({ appearance_version: 4, icon_pack: 'phosphor' });
    expect(migrateAppearance({ ...raw, appearance_version: '4' }).values.appearance_version).toBe(4);
    expect(migrateAppearance({ ...raw, appearance_version: 2.5 }).values.appearance_version).toBe(3);
    expect(migrateAppearance({ ...raw, appearance_version: 1 }).values.appearance_version).toBe(3);
  });

  it('non-object input is treated as an empty file', () => {
    expect(migrateAppearance(null).values.color_scheme).toBe('modern');
    expect(migrateAppearance([1, 2]).values.color_scheme).toBe('modern');
  });

  it('is idempotent and a migrated result needs no second write', () => {
    const text = fc.option(
      fc.oneof(
        fc.constantFrom('default', 'macos', 'windows', 'ubuntu', 'ocean', 'modern', 'ember', 'win-blue', 'ubuntu-yaru', 'lucide', 'codicons', 'hugeicons', 'compact', 'native', 'dark', 'system', 'bogus'),
        fc.string(),
      ),
      { nil: undefined },
    );
    const version = fc.option(fc.oneof(fc.integer({ min: 0, max: 5 }), fc.constantFrom('2', '1', '3', '4', 'x')), { nil: undefined });
    fc.assert(
      fc.property(
        fc.record(
          { appearance_version: version, platform_theme: text, color_scheme: text, icon_pack: text, theme: text, ui_density: text, title_bar_style: text },
          { requiredKeys: [] },
        ),
        (raw) => {
          const once = migrateAppearance(raw);
          const file = applyAppearanceMigration(raw, once.values);
          for (const key of RETIRED_KEYS) expect(file).not.toHaveProperty(key);
          const twice = migrateAppearance(file);
          expect(twice.values).toEqual(once.values);
          expect(twice.changed).toBe(false);
        },
      ),
    );
  });

  it('applyAppearanceMigration sets the keys, drops every retired key and keeps the rest, without mutating', () => {
    const settings = { theme: 'dark', platform_theme: 'macos', color_scheme: 'macos-blue', ui_density: 'compact', title_bar_style: 'custom', recent_vaults: ['/a'] };
    const next = applyAppearanceMigration(settings, migrateAppearance(settings).values);
    expect(next).toEqual({ theme: 'dark', color_scheme: 'modern', icon_pack: 'phosphor', appearance_version: 3, recent_vaults: ['/a'] });
    expect(settings.platform_theme).toBe('macos');
    expect(settings.ui_density).toBe('compact');
  });

  it('the table equals src/lib/appearance/migration-table.json (read with fs)', () => {
    const json = JSON.parse(fs.readFileSync(path.join(REPO, 'src', 'lib', 'appearance', 'migration-table.json'), 'utf8'));
    expect(APPEARANCE_MIGRATION_TABLE).toEqual(json);
  });
});

describe('readSettings() runs the migration on the raw file (temp data dir)', () => {
  let writes: MockInstance<typeof fs.writeFileSync>;
  let swaps: MockInstance<typeof fs.renameSync>;

  beforeEach(() => {
    dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-appearance-'));
    vi.resetModules();
    writes = vi.spyOn(fs, 'writeFileSync');
    swaps = vi.spyOn(fs, 'renameSync');
  });

  afterEach(() => {
    writes.mockRestore();
    swaps.mockRestore();
    fs.rmSync(dataDir.current, { recursive: true, force: true });
  });

  async function readTwice(file: Record<string, unknown>) {
    const settingsFile = path.join(dataDir.current, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify(file));
    const saves = () => swaps.mock.calls.filter(([, to]) => path.basename(String(to)) === 'settings.json').length;
    const { readSettings } = await import('../../ipc/settings.js');
    const first = readSettings();
    const writesAfterFirst = saves();
    const second = readSettings();
    const writesAfterSecond = saves();
    const onDisk = JSON.parse(fs.readFileSync(settingsFile, 'utf8'));
    return { first, second, writesAfterFirst, writesAfterSecond, onDisk };
  }

  it('macos + macos-blue: Modern with Phosphor, one write-back, none on the second read', async () => {
    const r = await readTwice({ theme: 'dark', platform_theme: 'macos', color_scheme: 'macos-blue', recent_vaults: ['/v/a.conduit'] });
    expect(r.first).toMatchObject({ color_scheme: 'modern', icon_pack: 'phosphor', appearance_version: 3, theme: 'dark' });
    for (const key of RETIRED_KEYS) expect(r.first).not.toHaveProperty(key);
    expect(r.writesAfterFirst).toBe(1);
    expect(r.writesAfterSecond).toBe(1);
    expect(r.second).toEqual(r.first);
    expect(r.onDisk).toEqual({ theme: 'dark', recent_vaults: ['/v/a.conduit'], color_scheme: 'modern', icon_pack: 'phosphor', appearance_version: 3 });
  });

  it('a wave-1 profile with codicons and the retired keys starts with the default pack and loses both keys', async () => {
    const r = await readTwice({ appearance_version: 2, icon_pack: 'codicons', ui_density: 'compact', title_bar_style: 'native' });
    expect(r.first).toMatchObject({ icon_pack: 'phosphor', color_scheme: 'modern', appearance_version: 3 });
    for (const key of RETIRED_KEYS) {
      expect(r.first).not.toHaveProperty(key);
      expect(r.onDisk).not.toHaveProperty(key);
    }
    expect(r.onDisk.icon_pack).toBe('phosphor');
    expect(r.writesAfterFirst).toBe(1);
    expect(r.writesAfterSecond).toBe(1);
  });

  it('default + ocean moves to the default scheme with Phosphor', async () => {
    const r = await readTwice({ platform_theme: 'default', color_scheme: 'ocean' });
    expect(r.first).toMatchObject({ color_scheme: 'modern', icon_pack: 'phosphor', appearance_version: 3 });
    expect(r.writesAfterFirst).toBe(1);
    expect(r.writesAfterSecond).toBe(1);
    expect(r.onDisk).not.toHaveProperty('platform_theme');
  });

  it('a file with no appearance keys gets the defaults written once', async () => {
    const r = await readTwice({ onboarding_completed: true, last_vault_path: null });
    expect(r.first).toMatchObject({ color_scheme: 'modern', icon_pack: 'phosphor', theme: 'system', appearance_version: 3 });
    expect(r.writesAfterFirst).toBe(1);
    expect(r.writesAfterSecond).toBe(1);
    expect(r.onDisk).toMatchObject({ onboarding_completed: true, last_vault_path: null, color_scheme: 'modern' });
  });

  it('a terminal font the person picked stays through the move from Lucide to Phosphor', async () => {
    const terminal = { fontSize: 15, scrollback: 5000, cursorBlink: false, fontFamily: 'Fira Code' };
    const r = await readTwice({ appearance_version: 2, color_scheme: 'modern', icon_pack: 'lucide', theme: 'dark', session_defaults_terminal: terminal });
    expect(r.writesAfterFirst).toBe(1);
    expect(r.first).toMatchObject({ icon_pack: 'phosphor', appearance_version: 3, session_defaults_terminal: terminal });
    expect(r.second).toEqual(r.first);
    expect(r.onDisk).toMatchObject({ icon_pack: 'phosphor', session_defaults_terminal: terminal });
  });

  it('an already migrated file is never rewritten', async () => {
    const r = await readTwice({ color_scheme: 'rose', icon_pack: 'hugeicons', theme: 'dark', appearance_version: 3 });
    expect(r.first).toMatchObject({ color_scheme: 'rose', icon_pack: 'hugeicons', theme: 'dark' });
    expect(r.writesAfterSecond).toBe(0);
  });

  it('a file from a newer build keeps its version and is never rewritten', async () => {
    const r = await readTwice({ color_scheme: 'ember', icon_pack: 'lucide', theme: 'system', appearance_version: 4 });
    expect(r.first).toMatchObject({ color_scheme: 'ember', icon_pack: 'lucide', appearance_version: 4 });
    expect(r.writesAfterSecond).toBe(0);
    expect(r.onDisk.appearance_version).toBe(4);
  });

  it('no settings file: the defaults, and nothing is written', async () => {
    const { readSettings } = await import('../../ipc/settings.js');
    writes.mockClear();
    const settings = readSettings();
    expect(settings).toMatchObject({ color_scheme: 'modern', icon_pack: 'phosphor', theme: 'system', appearance_version: 3 });
    for (const key of RETIRED_KEYS) expect(settings).not.toHaveProperty(key);
    expect(writes).not.toHaveBeenCalled();
  });

  it('a failed write-back is logged and the migrated values are still returned', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const settingsFile = path.join(dataDir.current, 'settings.json');
    fs.writeFileSync(settingsFile, JSON.stringify({ platform_theme: 'windows', color_scheme: 'win-blue' }));
    writes.mockImplementation(() => {
      throw new Error('read-only');
    });
    const { readSettings } = await import('../../ipc/settings.js');
    expect(readSettings()).toMatchObject({ color_scheme: 'modern', icon_pack: 'fluent' });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});

describe('the move to Phosphor through a settings file, over a person\'s lifetime', () => {
  type SaveHandler = (event: unknown, args: { settings: Record<string, unknown> }) => Promise<unknown>;

  const home = () => path.join(dataDir.current, 'settings.json');
  const writeFile = (file: Record<string, unknown>) => fs.writeFileSync(home(), JSON.stringify(file));
  const onDisk = () => JSON.parse(fs.readFileSync(home(), 'utf8')) as Record<string, unknown>;
  const LUCIDE_V2 = { appearance_version: 2, icon_pack: 'lucide', color_scheme: 'ember', theme: 'dark', onboarding_completed: true };

  /** The app started again: fresh modules, the same settings file. */
  async function start() {
    vi.resetModules();
    const { ipcMain } = await import('electron');
    const handle = vi.mocked(ipcMain.handle);
    handle.mockClear();
    const settings = await import('../../ipc/settings.js');
    settings.registerSettingsHandlers();
    const save = handle.mock.calls.find(([channel]) => channel === 'settings_save')![1] as unknown as SaveHandler;
    return {
      read: settings.readSettings,
      save: (next: Record<string, unknown>) => save({}, { settings: next }),
    };
  }

  beforeEach(async () => {
    dataDir.current = fs.mkdtempSync(path.join(os.tmpdir(), 'conduit-appearance-'));
    vi.resetModules();
    const { AppState } = await import('../state.js');
    vi.mocked(AppState.getInstance).mockReturnValue({ getMainWindow: () => null, approvalQueue: null } as never);
  });

  afterEach(() => fs.rmSync(dataDir.current, { recursive: true, force: true }));

  it('a fresh install starts on Phosphor and a pick of Lucide lasts', async () => {
    let app = await start();
    expect(app.read()).toMatchObject({ icon_pack: 'phosphor', appearance_version: 3 });
    await app.save({ ...app.read(), icon_pack: 'lucide' });
    app = await start();
    expect(app.read().icon_pack).toBe('lucide');
  });

  it('an update moves Lucide once and keeps the scheme; picking Lucide again lasts', async () => {
    writeFile(LUCIDE_V2);
    let app = await start();
    expect(app.read()).toMatchObject({ icon_pack: 'phosphor', color_scheme: 'ember', theme: 'dark' });
    expect(onDisk()).toMatchObject({ icon_pack: 'phosphor', appearance_version: 3 });
    await app.save({ ...app.read(), icon_pack: 'lucide' });
    app = await start();
    expect(app.read().icon_pack).toBe('lucide');
    expect(onDisk()).toMatchObject({ icon_pack: 'lucide', appearance_version: 3 });
  });

  it('after an update, a downgrade and an update again the choice made in between stays', async () => {
    writeFile(LUCIDE_V2);
    (await start()).read();
    // Version 2 builds keep a higher version and every valid pack, so only the person's own pick changes the file.
    writeFile({ ...onDisk(), icon_pack: 'lucide' });
    expect((await start()).read()).toMatchObject({ icon_pack: 'lucide', appearance_version: 3 });
  });

  it('a settings file copied to a second computer keeps the pick; an old file there moves by itself', async () => {
    writeFile({ ...LUCIDE_V2, appearance_version: 3 });
    expect((await start()).read().icon_pack).toBe('lucide');
    writeFile(LUCIDE_V2);
    expect((await start()).read().icon_pack).toBe('phosphor');
  });

  it('a save that carries an old version, or none, cannot bring the move back', async () => {
    writeFile(LUCIDE_V2);
    for (const appearance_version of [2, undefined]) {
      const app = await start();
      await app.save({ ...app.read(), icon_pack: 'lucide', appearance_version });
      expect(onDisk()).toMatchObject({ icon_pack: 'lucide', appearance_version: 3 });
      expect((await start()).read().icon_pack).toBe('lucide');
    }
  });

  describe('a file from a newer build, with choices this one does not know', () => {
    const NEWER = { appearance_version: 9, icon_pack: 'pack-of-9', color_scheme: 'scheme-of-9', theme: 'theme-of-9', onboarding_completed: true };
    const CHOICES = { icon_pack: 'pack-of-9', color_scheme: 'scheme-of-9', theme: 'theme-of-9' };

    it('shows the defaults and leaves the choices in the file, on every read', async () => {
      writeFile(NEWER);
      const before = fs.readFileSync(home(), 'utf8');
      for (let launch = 0; launch < 2; launch++) {
        expect((await start()).read()).toMatchObject({ icon_pack: 'phosphor', color_scheme: 'modern', theme: 'system', appearance_version: 9 });
      }
      expect(fs.readFileSync(home(), 'utf8')).toBe(before);
    });

    it('keeps them when the app saves something else, or drops a retired key', async () => {
      writeFile({ ...NEWER, ui_density: 'compact' });
      const app = await start();
      await app.save({ ...app.read(), ui_scale: 1.25 });
      expect(onDisk()).toMatchObject({ ...CHOICES, appearance_version: 9, ui_scale: 1.25 });
      expect(onDisk()).not.toHaveProperty('ui_density');
    });

    it('replaces only the one the person picks here', async () => {
      writeFile(NEWER);
      const app = await start();
      await app.save({ ...app.read(), icon_pack: 'lucide' });
      expect(onDisk()).toMatchObject({ ...CHOICES, icon_pack: 'lucide' });
      expect((await start()).read().icon_pack).toBe('lucide');
      await app.save({ ...app.read(), icon_pack: 'phosphor' });
      expect(onDisk()).toMatchObject({ ...CHOICES, icon_pack: 'phosphor' });
    });

    it('still cleans a name no build knows from a file of this version', async () => {
      writeFile({ ...NEWER, appearance_version: 3 });
      (await start()).read();
      expect(onDisk()).toMatchObject({ icon_pack: 'phosphor', color_scheme: 'modern', theme: 'system' });
    });
  });

  it.runIf(process.platform !== 'win32')('a file that cannot be written shows the move, stays as it was, and a pick is refused aloud', async () => {
    writeFile(LUCIDE_V2);
    const before = fs.readFileSync(home(), 'utf8');
    fs.chmodSync(home(), 0o444);
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const app = await start();
    expect(app.read()).toMatchObject({ icon_pack: 'phosphor', color_scheme: 'ember', theme: 'dark' });
    await expect(app.save({ ...app.read(), icon_pack: 'lucide' })).rejects.toThrow();
    expect(fs.readFileSync(home(), 'utf8')).toBe(before);
    fs.chmodSync(home(), 0o644);
    await app.save({ ...app.read(), icon_pack: 'lucide' });
    expect((await start()).read()).toMatchObject({ icon_pack: 'lucide', color_scheme: 'ember', theme: 'dark' });
    warn.mockRestore();
  });
});
