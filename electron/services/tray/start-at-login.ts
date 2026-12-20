// The tray's Start at login switch on each system. macOS and Windows have a system login item; Linux
// has none in Electron, so the switch writes or removes an entry in the desktop autostart folder.

import path from 'node:path';

export interface LoginItemApp {
  getLoginItemSettings(): { openAtLogin: boolean; executableWillLaunchAtLogin?: boolean };
  setLoginItemSettings(settings: { openAtLogin: boolean; name?: string }): void;
}

export interface AutostartFiles {
  /** The file's text, or null when it does not exist. */
  read(file: string): string | null;
  /** Writes the file, making its folder if needed. */
  write(file: string, content: string): void;
  remove(file: string): void;
}

export interface StartAtLoginDeps {
  readonly platform: NodeJS.Platform;
  readonly app: LoginItemApp;
  readonly files: AutostartFiles;
  readonly env: NodeJS.ProcessEnv;
  readonly home: string;
  readonly execPath: string;
  /** This build's data folder name, so dev and installed builds keep separate entries. */
  readonly id: string;
  readonly appName: string;
}

export interface StartAtLogin {
  isOn(): boolean;
  set(on: boolean): void;
}

function autostartFile(deps: StartAtLoginDeps): string {
  const configured = deps.env.XDG_CONFIG_HOME;
  const config = configured && path.posix.isAbsolute(configured) ? configured : path.posix.join(deps.home, '.config');
  return path.posix.join(config, 'autostart', `${deps.id}.desktop`);
}

/** One Exec argument, quoted and escaped as the desktop entry rules say (quoting first, then the string escape). */
function execArgument(file: string): string {
  if (/[\r\n]/.test(file)) throw new Error('The app path has a line break, so it cannot start at login.');
  const quoted = file.replace(/["`$\\]/g, (c) => `\\${c}`);
  return `"${quoted.replace(/\\/g, '\\\\').replace(/%/g, '%%')}"`;
}

function desktopEntry(deps: StartAtLoginDeps): string {
  const target = deps.env.APPIMAGE || deps.execPath;
  return [
    '[Desktop Entry]',
    'Type=Application',
    'Version=1.0',
    `Name=${deps.appName}`,
    `Exec=${execArgument(target)}`,
    'Terminal=false',
    'X-GNOME-Autostart-enabled=true',
    '',
  ].join('\n');
}

function linuxAutostart(deps: StartAtLoginDeps): StartAtLogin {
  const file = autostartFile(deps);
  return {
    isOn() {
      const content = deps.files.read(file);
      return content !== null && !/^Hidden\s*=\s*true\s*$/m.test(content);
    },
    set(on) {
      if (on) deps.files.write(file, desktopEntry(deps));
      else deps.files.remove(file);
    },
  };
}

export function startAtLogin(deps: StartAtLoginDeps): StartAtLogin {
  if (deps.platform === 'linux') return linuxAutostart(deps);
  if (deps.platform === 'win32') {
    // Electron reads openAtLogin only under the app id, so a named entry is found by this program's path instead.
    return {
      isOn: () => deps.app.getLoginItemSettings().executableWillLaunchAtLogin === true,
      set: (on) => deps.app.setLoginItemSettings({ openAtLogin: on, name: deps.appName }),
    };
  }
  return {
    isOn: () => deps.app.getLoginItemSettings().openAtLogin,
    set: (on) => deps.app.setLoginItemSettings({ openAtLogin: on }),
  };
}
