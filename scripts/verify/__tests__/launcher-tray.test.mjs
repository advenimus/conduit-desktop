// @vitest-environment node
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, it } from 'vitest';
import { writeLauncher } from '../lib/launcher.mjs';

// Run the generated launcher with a separate app entry, as for a cached release.
// Even a regression can only construct this counter, never a system tray.
it.each([
  ['quiet', {}, 0],
  ['visible', { CV_QUIET: '0' }, 0],
  ['native tray check', { CV_NATIVE_TRAY: '1' }, 1],
])('%s device records a working tray', (_mode, extra, expected) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'verify tray '));
  try {
    const launcher = writeLauncher(root, { version: '1.0.0' });
    const electron = path.join(root, 'node_modules', 'electron');
    fs.mkdirSync(electron, { recursive: true });
    fs.writeFileSync(path.join(electron, 'package.json'), JSON.stringify({ type: 'module', exports: './index.js' }));
    fs.writeFileSync(path.join(electron, 'index.js'), `
      import { EventEmitter } from 'node:events';
      export const app = Object.assign(new EventEmitter(), {
        setPath() {}, setActivationPolicy() {}, commandLine: { appendSwitch() {} },
      });
      export const ipcMain = new EventEmitter(), globalShortcut = {}, powerMonitor = {};
      export class BrowserWindow {}
      export class Notification {}
      export let created = 0;
      export class Tray extends EventEmitter {
        constructor() { super(); created++; }
        setToolTip() {}
        setTitle() {}
        setContextMenu() {}
        popUpContextMenu() {}
        destroy() { this.dead = true; }
        isDestroyed() { return !!this.dead; }
      }
    `);
    const main = path.join(root, 'released.mjs');
    fs.writeFileSync(main, `
      import assert from 'node:assert/strict';
      import { Tray, created, app } from 'electron';
      const tray = new Tray();
      assert.equal(created, ${expected});
      const menu = { items: [{ click: () => app.emit('show') }] };
      let shown = 0;
      app.on('show', () => shown++);
      tray.on('click', () => shown++);
      tray.setContextMenu(menu);
      tray.setToolTip('Conduit');
      tray.setTitle('1');
      const rec = globalThis.__cvTray;
      assert.deepEqual(rec, { tray, menu, toolTip: 'Conduit', title: '1' });
      rec.menu.items[0].click();
      rec.tray.emit('click');
      assert.equal(shown, 2);
      assert.equal(tray.isDestroyed(), false);
      tray.destroy();
      assert.equal(tray.isDestroyed(), true);
    `);
    const child = spawnSync(process.execPath, [path.join(launcher, 'main.mjs')], {
      env: { CV_APPDATA: root, CV_MAIN_JS: main, CV_LOG: path.join(root, 'log'), ...extra },
      encoding: 'utf8',
    });
    expect(child.status, child.stderr).toBe(0);
  } finally {
    fs.rmSync(root, { recursive: true, force: true });
  }
});
