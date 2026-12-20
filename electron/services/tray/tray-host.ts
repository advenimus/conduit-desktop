// Whether the user can get back to a hidden window. On Linux the tray icon shows only where a status
// notifier host is registered (the check Electron's own tray makes), so with none the closed window is
// minimised instead of hidden and stays in the desktop's window list.

export type RunCommand = (command: string, args: readonly string[]) => Promise<string>;

const WATCHER = 'org.kde.StatusNotifierWatcher';
const PROPERTY = 'IsStatusNotifierHostRegistered';

const QUERIES: readonly { command: string; args: readonly string[]; registered: RegExp; none: RegExp }[] = [
  {
    command: 'gdbus',
    args: ['call', '--session', '--dest', WATCHER, '--object-path', '/StatusNotifierWatcher',
      '--method', 'org.freedesktop.DBus.Properties.Get', WATCHER, PROPERTY],
    registered: /^\(<true>,\)$/,
    none: /^\(<false>,\)$/,
  },
  {
    command: 'dbus-send',
    args: ['--session', '--print-reply=literal', `--dest=${WATCHER}`, '/StatusNotifierWatcher',
      'org.freedesktop.DBus.Properties.Get', `string:${WATCHER}`, `string:${PROPERTY}`],
    registered: /^variant\s+boolean true$/,
    none: /^variant\s+boolean false$/,
  },
];

export async function linuxTrayShown(run: RunCommand): Promise<boolean> {
  for (const query of QUERIES) {
    let output: string;
    try {
      output = (await run(query.command, query.args)).trim();
    } catch {
      continue;
    }
    if (query.registered.test(output)) return true;
    if (query.none.test(output)) return false;
  }
  return false;
}

export type CloseAction = 'hide' | 'minimize';

export function closeAction(platform: NodeJS.Platform, trayShown: boolean): CloseAction {
  return platform === 'linux' && !trayShown ? 'minimize' : 'hide';
}

/**
 * The close action, known before the window closes since closing cannot wait on the desktop. On Linux
 * it minimises until a check has found the tray, and each check updates it for the next close.
 */
export function closeActionWatch(platform: NodeJS.Platform, run: RunCommand): { now(): CloseAction; check(): Promise<void> } {
  let trayShown = false;
  return {
    now: () => closeAction(platform, trayShown),
    async check() {
      if (platform === 'linux') trayShown = await linuxTrayShown(run);
    },
  };
}
