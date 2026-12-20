// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { closeAction, closeActionWatch, linuxTrayShown, type RunCommand } from '../tray-host.js';

const GDBUS = ['call', '--session', '--dest', 'org.kde.StatusNotifierWatcher', '--object-path', '/StatusNotifierWatcher',
  '--method', 'org.freedesktop.DBus.Properties.Get', 'org.kde.StatusNotifierWatcher', 'IsStatusNotifierHostRegistered'];
const DBUS_SEND = ['--session', '--print-reply=literal', '--dest=org.kde.StatusNotifierWatcher', '/StatusNotifierWatcher',
  'org.freedesktop.DBus.Properties.Get', 'string:org.kde.StatusNotifierWatcher', 'string:IsStatusNotifierHostRegistered'];

function runner(answers: Record<string, string | Error>): { run: RunCommand; asked: string[][] } {
  const asked: string[][] = [];
  const run: RunCommand = async (command, args) => {
    asked.push([command, ...args]);
    const answer = answers[command] ?? new Error(`${command}: not found`);
    if (answer instanceof Error) throw answer;
    return answer;
  };
  return { run, asked };
}

describe('whether a Linux desktop shows tray icons', () => {
  it('asks the status notifier watcher, as Electron does, whether a tray host is registered', async () => {
    const r = runner({ gdbus: '(<true>,)\n' });
    expect(await linuxTrayShown(r.run)).toBe(true);
    expect(r.asked).toEqual([['gdbus', ...GDBUS]]);
  });

  it('reads a watcher with no host as no tray', async () => {
    expect(await linuxTrayShown(runner({ gdbus: '(<false>,)\n' }).run)).toBe(false);
  });

  it('falls back to dbus-send when gdbus is missing', async () => {
    const r = runner({ 'dbus-send': '   variant       boolean true\n' });
    expect(await linuxTrayShown(r.run)).toBe(true);
    expect(r.asked).toEqual([['gdbus', ...GDBUS], ['dbus-send', ...DBUS_SEND]]);
    expect(await linuxTrayShown(runner({ 'dbus-send': '   variant       boolean false\n' }).run)).toBe(false);
  });

  it('counts no watcher, no tool or an answer it cannot read as no tray, so the window stays reachable', async () => {
    expect(await linuxTrayShown(runner({ gdbus: new Error('The name org.kde.StatusNotifierWatcher was not provided') }).run)).toBe(false);
    expect(await linuxTrayShown(runner({}).run)).toBe(false);
    expect(await linuxTrayShown(runner({ gdbus: 'something else' }).run)).toBe(false);
  });
});

describe('what closing the main window does', () => {
  it('hides it on macOS and Windows, where the tray is always there to bring it back', () => {
    expect([closeAction('darwin', false), closeAction('win32', false)]).toEqual(['hide', 'hide']);
  });

  it('on Linux hides it only when the desktop shows the tray, and otherwise minimises it', () => {
    expect([closeAction('linux', true), closeAction('linux', false)]).toEqual(['hide', 'minimize']);
  });
});

describe('the close action the app keeps up to date', () => {
  it('on Linux minimises until a check finds the tray, and follows each later check', async () => {
    let answer = '(<true>,)';
    const close = closeActionWatch('linux', async () => answer);
    expect(close.now()).toBe('minimize');
    await close.check();
    expect(close.now()).toBe('hide');
    answer = '(<false>,)';
    await close.check();
    expect(close.now()).toBe('minimize');
  });

  it('on macOS and Windows always hides and never asks the desktop', async () => {
    const r = runner({});
    for (const platform of ['darwin', 'win32'] as const) {
      const close = closeActionWatch(platform, r.run);
      await close.check();
      expect(close.now()).toBe('hide');
    }
    expect(r.asked).toEqual([]);
  });
});
