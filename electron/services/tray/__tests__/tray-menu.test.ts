// @vitest-environment node
import { describe, expect, it, vi } from 'vitest';
import type { MenuItemConstructorOptions } from 'electron';
import { trayMenu, trayTitle, type TrayMenuActions } from '../tray-menu.js';
import type { TrayStatus } from '../tray-status.js';

const QUIET: TrayStatus = { waiting: 0, needsYou: [], workingNow: [], vaults: 'No vaults open', quit: null };

const BUSY: TrayStatus = {
  waiting: 1,
  needsYou: [{ label: 'Renew Birchwood certificate', detail: 'Terminal execute on bw-app01', open: { kind: 'chat', chatId: 'c1' } }],
  workingNow: [{ label: 'Patch Harbor domain controller', detail: '2 sessions', open: { kind: 'chat', chatId: 'c2' } }],
  vaults: '3 vaults open',
  quit: 'Stops 2 running chats and closes 2 sessions.',
};

function actions() {
  const fns = { open: vi.fn(), showConduit: vi.fn(), newChat: vi.fn(), picker: vi.fn(), setStartAtLogin: vi.fn(), quit: vi.fn() };
  return fns satisfies TrayMenuActions;
}

const shape = (items: MenuItemConstructorOptions[]) =>
  items.map((i) => (i.type === 'separator' ? '---' : [i.type ?? 'normal', i.label, i.sublabel ?? null, i.enabled ?? true]));

const item = (items: MenuItemConstructorOptions[], label: string) => items.find((i) => i.label === label)!;
const click = (i: MenuItemConstructorOptions) => (i.click as unknown as () => void)();

describe('the tray menu', () => {
  it('lists only the chats that need the user or are working, then the vault count, Show Conduit, New chat and Quit', () => {
    expect(shape(trayMenu(BUSY, false, actions()))).toEqual([
      ['header', 'Needs you', null, true],
      ['normal', 'Renew Birchwood certificate', 'Terminal execute on bw-app01', true],
      ['header', 'Working now', null, true],
      ['normal', 'Patch Harbor domain controller', '2 sessions', true],
      '---',
      ['normal', '3 vaults open', null, false],
      '---',
      ['normal', 'Show Conduit', null, true],
      ['normal', 'New chat', null, true],
      ['normal', 'Credential picker', null, true],
      ['checkbox', 'Start at login', null, true],
      '---',
      ['normal', 'Quit Conduit', 'Stops 2 running chats and closes 2 sessions.', true],
    ]);
  });

  it('shows no chat sections when nothing runs, and Quit says nothing it would stop', () => {
    const items = trayMenu(QUIET, false, actions());
    expect(items.some((i) => i.type === 'header')).toBe(false);
    expect(item(items, 'Quit Conduit').sublabel).toBeUndefined();
    expect(items[0].label).toBe('No vaults open');
  });

  it('opens the chat of a row', () => {
    const a = actions();
    const items = trayMenu(BUSY, false, a);
    click(item(items, 'Renew Birchwood certificate'));
    click(item(items, 'Patch Harbor domain controller'));
    expect(a.open.mock.calls).toEqual([[{ kind: 'chat', chatId: 'c1' }], [{ kind: 'chat', chatId: 'c2' }]]);
  });

  it('wires Show Conduit, New chat, Credential picker and Quit', () => {
    const a = actions();
    const items = trayMenu(QUIET, false, a);
    for (const label of ['Show Conduit', 'New chat', 'Credential picker', 'Quit Conduit']) click(item(items, label));
    expect([a.showConduit, a.newChat, a.picker, a.quit].map((f) => f.mock.calls.length)).toEqual([1, 1, 1, 1]);
  });

  it('ticks Start at login when it is on, and a click turns it the other way', () => {
    const on = actions();
    const ticked = item(trayMenu(QUIET, true, on), 'Start at login');
    expect(ticked.checked).toBe(true);
    click(ticked);
    const off = actions();
    click(item(trayMenu(QUIET, false, off), 'Start at login'));
    expect([on.setStartAtLogin.mock.calls, off.setStartAtLogin.mock.calls]).toEqual([[[false]], [[true]]]);
  });
});

describe('the count next to the tray icon', () => {
  it('shows how many questions wait, and nothing when none do', () => {
    expect(trayTitle(BUSY)).toBe('1');
    expect(trayTitle({ ...BUSY, waiting: 12 })).toBe('12');
    expect(trayTitle(QUIET)).toBe('');
  });
});

describe('the tray menu on Windows and Linux, which have no section headers or second lines', () => {
  it.each(['win32', 'linux'] as const)('on %s shows the same items, with headers as plain lines and details in the label', (platform) => {
    expect(shape(trayMenu(BUSY, false, actions(), platform))).toEqual([
      ['normal', 'Needs you', null, false],
      ['normal', 'Renew Birchwood certificate: Terminal execute on bw-app01', null, true],
      ['normal', 'Working now', null, false],
      ['normal', 'Patch Harbor domain controller: 2 sessions', null, true],
      '---',
      ['normal', '3 vaults open', null, false],
      '---',
      ['normal', 'Show Conduit', null, true],
      ['normal', 'New chat', null, true],
      ['normal', 'Credential picker', null, true],
      ['checkbox', 'Start at login', null, true],
      '---',
      ['normal', 'Stops 2 running chats and closes 2 sessions.', null, false],
      ['normal', 'Quit Conduit', null, true],
    ]);
  });

  it('says nothing above Quit when nothing runs, and a row still opens its chat', () => {
    const a = actions();
    expect(shape(trayMenu(QUIET, false, a, 'win32')).slice(-2)).toEqual(['---', ['normal', 'Quit Conduit', null, true]]);
    click(item(trayMenu(BUSY, false, a, 'linux'), 'Renew Birchwood certificate: Terminal execute on bw-app01'));
    expect(a.open.mock.calls).toEqual([[{ kind: 'chat', chatId: 'c1' }]]);
  });
});
