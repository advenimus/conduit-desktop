/** The real system behind the tray's Start at login switch and the close action. */

import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { app } from 'electron';
import { getDataDir } from '../services/env-config.js';
import { startAtLogin, type AutostartFiles, type StartAtLogin } from '../services/tray/start-at-login.js';
import { closeActionWatch, type CloseAction, type RunCommand } from '../services/tray/tray-host.js';

const DESKTOP_QUERY_TIMEOUT_MS = 2_000;

const autostartFiles: AutostartFiles = {
  read(file) {
    try {
      return fs.readFileSync(file, 'utf-8');
    } catch (err) {
      // An entry that cannot be read starts nothing, so the switch shows off; the tray keeps updating.
      if ((err as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error('[tray] The autostart entry could not be read', { code: (err as NodeJS.ErrnoException).code ?? 'unknown' });
      }
      return null;
    }
  },
  write(file, content) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content, { mode: 0o644 });
  },
  remove(file) {
    fs.rmSync(file, { force: true });
  },
};

export function systemStartAtLogin(): StartAtLogin {
  return startAtLogin({
    platform: process.platform,
    app,
    files: autostartFiles,
    env: process.env,
    home: os.homedir(),
    execPath: process.execPath,
    id: path.basename(getDataDir()),
    appName: app.getName(),
  });
}

const runCommand: RunCommand = (command, args) =>
  new Promise((resolve, reject) => {
    execFile(command, [...args], { timeout: DESKTOP_QUERY_TIMEOUT_MS, windowsHide: true }, (err, stdout) => {
      if (err) reject(err);
      else resolve(stdout);
    });
  });

/** What closing the main window does now; checked again in the background after every close. */
export function systemCloseAction(): { now(): CloseAction; check(): void } {
  const watch = closeActionWatch(process.platform, runCommand);
  const check = () => {
    void watch.check();
  };
  check();
  return { now: () => watch.now(), check };
}
