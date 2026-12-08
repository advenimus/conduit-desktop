// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { startAtLogin, type StartAtLoginDeps } from '../start-at-login.js';

function fakes(overrides: Partial<StartAtLoginDeps> = {}) {
  const files = new Map<string, string>();
  const loginItems: unknown[] = [];
  let openAtLogin = false;
  const deps: StartAtLoginDeps = {
    platform: 'linux',
    app: {
      getLoginItemSettings: () => ({ openAtLogin }),
      setLoginItemSettings: (settings) => {
        loginItems.push(settings);
        openAtLogin = settings.openAtLogin;
      },
    },
    files: {
      read: (p) => files.get(p) ?? null,
      write: (p, content) => void files.set(p, content),
      remove: (p) => void files.delete(p),
    },
    env: {},
    home: '/home/sam',
    execPath: '/opt/Conduit/conduit',
    id: 'conduit',
    appName: 'Conduit',
    ...overrides,
  };
  return { deps, files, loginItems };
}

const ENTRY = '/home/sam/.config/autostart/conduit.desktop';

describe('start at login on macOS and Windows', () => {
  it('on macOS uses the system login item, as before', () => {
    const f = fakes({ platform: 'darwin' });
    const login = startAtLogin(f.deps);
    login.set(true);
    expect([f.loginItems, login.isOn(), f.files.size]).toEqual([[{ openAtLogin: true }], true, 0]);
  });

  it('on Windows names its startup entry after this build, so the dev build never replaces the installed one', () => {
    const f = fakes({ platform: 'win32', appName: 'Conduit Dev' });
    const login = startAtLogin(f.deps);
    login.set(true);
    login.set(false);
    expect([f.loginItems, f.files.size]).toEqual([
      [{ openAtLogin: true, name: 'Conduit Dev' }, { openAtLogin: false, name: 'Conduit Dev' }],
      0,
    ]);
  });

  it('on Windows reads the switch from whether this program starts at login, since a named entry is not read back as openAtLogin', () => {
    const reads = (settings: { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean }) =>
      startAtLogin(fakes({ platform: 'win32', app: { getLoginItemSettings: () => settings, setLoginItemSettings: () => {} } }).deps).isOn();
    expect([
      reads({ openAtLogin: false, executableWillLaunchAtLogin: true }),
      reads({ openAtLogin: true, executableWillLaunchAtLogin: false }),
      reads({ openAtLogin: false }),
    ]).toEqual([true, false, false]);
  });
});

describe('start at login on Linux, through the desktop autostart folder', () => {
  it('is off until turned on, then writes an autostart entry that runs this build', () => {
    const f = fakes();
    const login = startAtLogin(f.deps);
    expect(login.isOn()).toBe(false);
    login.set(true);
    expect(login.isOn()).toBe(true);
    expect(f.files.get(ENTRY)).toBe(
      '[Desktop Entry]\nType=Application\nVersion=1.0\nName=Conduit\nExec="/opt/Conduit/conduit"\nTerminal=false\nX-GNOME-Autostart-enabled=true\n',
    );
    expect(f.loginItems).toEqual([]);
  });

  it('turning it off removes the entry', () => {
    const f = fakes();
    const login = startAtLogin(f.deps);
    login.set(true);
    login.set(false);
    expect([login.isOn(), f.files.has(ENTRY)]).toEqual([false, false]);
  });

  it('uses XDG_CONFIG_HOME when it is an absolute path, and ignores a relative one', () => {
    const set = fakes({ env: { XDG_CONFIG_HOME: '/data/cfg' }, id: 'conduit-dev' });
    startAtLogin(set.deps).set(true);
    expect([...set.files.keys()]).toEqual(['/data/cfg/autostart/conduit-dev.desktop']);
    const relative = fakes({ env: { XDG_CONFIG_HOME: 'cfg' } });
    startAtLogin(relative.deps).set(true);
    expect([...relative.files.keys()]).toEqual([ENTRY]);
  });

  it('starts the AppImage file itself rather than its short-lived mount', () => {
    const f = fakes({ env: { APPIMAGE: '/home/sam/Apps/Conduit.AppImage' }, execPath: '/tmp/.mount_ConduiX/conduit' });
    startAtLogin(f.deps).set(true);
    expect(f.files.get(ENTRY)).toContain('\nExec="/home/sam/Apps/Conduit.AppImage"\n');
  });

  it('quotes a path with spaces, quotes, dollar signs, backticks, backslashes and percent signs the way the desktop entry rules say', () => {
    const f = fakes({ execPath: '/opt/My Apps/a"b$c`d\\e%f/conduit' });
    startAtLogin(f.deps).set(true);
    expect(f.files.get(ENTRY)).toContain('\nExec="/opt/My Apps/a\\\\"b\\\\$c\\\\`d\\\\\\\\e%%f/conduit"\n');
  });

  it('refuses a path with a line break rather than write a broken entry', () => {
    const f = fakes({ execPath: '/opt/a\nb/conduit' });
    expect(() => startAtLogin(f.deps).set(true)).toThrow(/line break/);
    expect(f.files.size).toBe(0);
  });

  it('reads an entry someone set to Hidden=true as off, as the autostart rules say', () => {
    const f = fakes();
    f.files.set(ENTRY, '[Desktop Entry]\nType=Application\nExec=conduit\nHidden=true\n');
    expect(startAtLogin(f.deps).isOn()).toBe(false);
  });
});
