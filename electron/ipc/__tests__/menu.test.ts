// @vitest-environment node
import fs from 'node:fs';
import { createRequire } from 'node:module';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

interface JsdomModule {
  JSDOM: new (html: string, options: { runScripts: 'dangerously'; virtualConsole: unknown }) => {
    window: { document: Document; KeyboardEvent: typeof KeyboardEvent; MouseEvent: typeof MouseEvent; close(): void };
  };
  VirtualConsole: new () => { on(event: 'log', listener: (message: unknown) => void): unknown };
}
// jsdom ships no type declarations and the electron tsconfig type-checks tests, so it is loaded untyped.
const { JSDOM, VirtualConsole } = createRequire(import.meta.url)('jsdom') as JsdomModule;

const electron = vi.hoisted(() => {
  const handlers = new Map<string, (...args: unknown[]) => unknown>();
  const windows: FakeWindow[] = [];
  const pageScript = vi.fn((_code: string): Promise<unknown> => Promise.resolve(true));
  interface FakeWindow {
    options: Record<string, unknown>;
    url: string;
    closed: boolean;
    shown: boolean;
    events: Map<string, (...args: unknown[]) => void>;
    contentEvents: Map<string, (...args: unknown[]) => void>;
  }
  class BrowserWindow {
    private readonly state: FakeWindow;
    readonly webContents: { on: (event: string, cb: (...args: unknown[]) => void) => void; mainFrame: { executeJavaScript: (code: string) => Promise<unknown> } };
    constructor(options: Record<string, unknown>) {
      this.state = { options, url: '', closed: false, shown: false, events: new Map(), contentEvents: new Map() };
      windows.push(this.state);
      this.webContents = {
        on: (event, cb) => void this.state.contentEvents.set(event, cb),
        mainFrame: { executeJavaScript: (code) => pageScript(code) },
      };
    }
    on(event: string, cb: (...args: unknown[]) => void) {
      this.state.events.set(event, cb);
    }
    loadURL(url: string) {
      this.state.url = url;
      return Promise.resolve();
    }
    isDestroyed() {
      return this.state.closed;
    }
    close() {
      this.state.closed = true;
      this.state.events.get('closed')?.();
    }
    show() {
      this.state.shown = true;
    }
  }
  return {
    handlers,
    windows,
    pageScript,
    BrowserWindow,
    ipcMain: { handle: (channel: string, fn: (...args: unknown[]) => unknown) => void handlers.set(channel, fn) },
    screen: { getDisplayNearestPoint: vi.fn(() => ({ workArea: { x: 0, y: 0, width: 1920, height: 1080 } })) },
    parent: {
      getContentBounds: () => ({ x: 50, y: 60, width: 1200, height: 800 }),
      webContents: { getZoomFactor: () => 1.25 },
    } as unknown,
  };
});

vi.mock('electron', () => ({ ipcMain: electron.ipcMain, BrowserWindow: electron.BrowserWindow, screen: electron.screen }));
const font = vi.hoisted(() => ({ script: null as string | null, load: vi.fn(() => Promise.resolve()) }));
vi.mock('../menu-font.js', () => ({ loadMenuFont: font.load, menuFontScript: () => font.script }));
vi.mock('../../services/state.js', () => ({
  AppState: { getInstance: () => ({ getMainWindow: () => electron.parent }) },
}));

import {
  MENU_METRICS,
  MENU_SHADOWS,
  MODERN_MENU_COLORS,
  buildMenuHtml,
  buildMenuModel,
  escapeHtml,
  estimateTextWidth,
  layoutMenu,
  menuColors,
  registerMenuHandlers,
  selectionFor,
  type MenuModel,
} from '../menu.js';

const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1080 };
const { top: TOP, side: SIDE, bottom: BOTTOM } = MENU_METRICS.shadow;
const W = MENU_METRICS.minWidth;
const ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16" aria-hidden="true"><path d="M0 0h16v16H0z"></path></svg>';
const CLEAN_ICON = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16" width="16" height="16"><path d="M0 0h16v16H0z"></path></svg>';

let warn: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
});
afterEach(() => {
  vi.restoreAllMocks();
});

const items = (n: number) => Array.from({ length: n }, (_, i) => ({ id: `item_${i}`, label: `Item ${i}` }));

describe('escapeHtml', () => {
  it('escapes & < > " and \'', () => {
    expect(escapeHtml(`a&b<c>d"e'f`)).toBe('a&amp;b&lt;c&gt;d&quot;e&#39;f');
  });
});

describe('buildMenuModel', () => {
  it('drops items whose id is not [A-Za-z0-9_:.-]{1,64}, with a warning', () => {
    const model = buildMenuModel([
      { id: 'ok_1', label: 'Kept' },
      { id: 'bad id', label: 'Space' },
      { id: `x'onmouseover='y`, label: 'Quote' },
      { id: '', label: 'Empty' },
      { id: 'a'.repeat(65), label: 'Long' },
      { id: 'agent_claude-code', label: 'Hyphen' },
      { id: 'ns:id.v2', label: 'Colon and dot' },
      { id: 42, label: 'Number' },
    ]);
    expect(model.ids).toEqual(['ok_1', 'agent_claude-code', 'ns:id.v2']);
    expect(warn).toHaveBeenCalledTimes(5);
  });

  it('drops malformed items and ignores unknown types and variants', () => {
    const model = buildMenuModel([null, 'x', { id: 'no_label' }, { id: 'a', label: 'A', type: 'bogus', variant: 'loud' }]);
    expect(model.ids).toEqual(['a']);
    expect(model.rows).toEqual([{ kind: 'item', label: 'A', danger: false, iconSvg: null, index: 0 }]);
  });

  it('numbers selectable items depth first and never numbers separators, headers or submenu parents', () => {
    const model = buildMenuModel([
      { id: 'h', label: 'Header', type: 'header' },
      { id: 'open', label: 'Open' },
      { id: 'sep', label: '', type: 'separator' },
      { id: 'open_with', label: 'Open With', children: [{ id: 'ext', label: 'External' }, { id: 'cred', label: 'Credential' }] },
      { id: 'sep', label: '', type: 'separator' },
      { id: 'delete', label: 'Delete', variant: 'danger' },
    ]);
    expect(model.ids).toEqual(['open', 'ext', 'cred', 'delete']);
    expect(model.rows.map((r) => r.kind)).toEqual(['header', 'item', 'separator', 'submenu', 'separator', 'item']);
    expect(model.submenus).toHaveLength(1);
    expect(model.submenus[0]).toEqual([
      { kind: 'item', label: 'External', danger: false, iconSvg: null, index: 1 },
      { kind: 'item', label: 'Credential', danger: false, iconSvg: null, index: 2 },
    ]);
    expect(model.rows[5]).toEqual({ kind: 'item', label: 'Delete', danger: true, iconSvg: null, index: 3 });
  });

  it('sanitizes each icon and drops the ones the allowlist rejects', () => {
    const model = buildMenuModel([
      { id: 'a', label: 'A', iconSvg: ICON },
      { id: 'b', label: 'B', iconSvg: '<svg><script>alert(1)</script></svg>' },
    ]);
    expect(model.rows).toEqual([
      { kind: 'item', label: 'A', danger: false, iconSvg: CLEAN_ICON, index: 0 },
      { kind: 'item', label: 'B', danger: false, iconSvg: null, index: 1 },
    ]);
  });

  it('treats an empty children list as a plain item and ignores nested submenus', () => {
    const model = buildMenuModel([
      { id: 'leaf', label: 'Leaf', children: [] },
      { id: 'parent', label: 'Parent', children: [{ id: 'child', label: 'Child', children: [{ id: 'grandchild', label: 'Deep' }] }] },
    ]);
    expect(model.ids).toEqual(['leaf', 'child']);
    expect(model.submenus[0]).toEqual([{ kind: 'item', label: 'Child', danger: false, iconSvg: null, index: 1 }]);
  });

  it('shows a parent whose children were all dropped as a plain item', () => {
    const model = buildMenuModel([{ id: 'parent', label: 'Parent', children: [{ id: 'bad id', label: 'x' }] }, { id: 'next', label: 'Next' }]);
    expect(model.submenus).toEqual([]);
    expect(model.rows).toEqual([
      { kind: 'item', label: 'Parent', danger: false, iconSvg: null, index: 0 },
      { kind: 'item', label: 'Next', danger: false, iconSvg: null, index: 1 },
    ]);
    expect(model.ids).toEqual(['parent', 'next']);
  });
});

describe('selectionFor', () => {
  const ids = ['open', 'ext', 'delete'];
  it('maps a flattened index back to its id', () => {
    expect(selectionFor('__MENU__:0', ids)).toBe('open');
    expect(selectionFor('__MENU__:2', ids)).toBe('delete');
  });
  it.each(['__MENU__:dismiss', '__MENU__:', '__MENU__:3', '__MENU__:-1', '__MENU__:1.5', '__MENU__:01', '__MENU__: 1', '__MENU__:delete'])(
    'resolves %s to null',
    (message) => {
      expect(selectionFor(message, ids)).toBeNull();
    },
  );
  it('ignores console messages that are not menu messages', () => {
    expect(selectionFor('some page log', ids)).toBeUndefined();
  });
});

describe('menuColors', () => {
  const valid = {
    overlay: '#101112',
    overlayBorder: '#202122',
    ink: '#212223',
    inkSecondary: '#303132',
    inkMuted: '#404142',
    hoverBg: '#505152',
    danger: '#707172',
    dangerHover: '#808182',
    divider: '#909192',
  };

  it('keeps valid #rrggbb values, inkSecondary and dangerHover included', () => {
    expect(menuColors(valid, 'dark')).toEqual(valid);
  });

  it('falls back to the Modern value for each invalid color, per theme', () => {
    const colors = { ...valid, inkSecondary: 'red', dangerHover: 'rgba(1,2,3,0.1)', divider: '#fff', overlay: '#12345g', inkMuted: '#1234567' };
    expect(menuColors(colors, 'light')).toEqual({
      ...valid,
      inkSecondary: MODERN_MENU_COLORS.light.inkSecondary,
      dangerHover: MODERN_MENU_COLORS.light.dangerHover,
      divider: MODERN_MENU_COLORS.light.divider,
      overlay: MODERN_MENU_COLORS.light.overlay,
      inkMuted: MODERN_MENU_COLORS.light.inkMuted,
    });
  });

  it('uses the dark Modern set for a missing payload or an unknown theme', () => {
    expect(menuColors(undefined, undefined)).toEqual(MODERN_MENU_COLORS.dark);
    expect(menuColors('x', 'sepia')).toEqual(MODERN_MENU_COLORS.dark);
  });

  /** One of the app's tokens as #rrggbb, its alpha flattened over the menu's surface, as the renderer sends it. */
  const tokens = JSON.parse(fs.readFileSync(new URL('../../../design-system/tokens/tokens.json', import.meta.url), 'utf8')) as Record<'light' | 'dark', Record<string, string>>;
  const channels = (hex: string) => [1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16));
  const flat = (mode: 'light' | 'dark', token: string) => {
    const [color, under] = [tokens[mode][token], channels(tokens[mode]['--c-overlay'])];
    const alpha = color.length === 9 ? Number.parseInt(color.slice(7), 16) / 255 : 1;
    return `#${channels(color).map((c, i) => Math.round(c * alpha + under[i] * (1 - alpha)).toString(16).padStart(2, '0')).join('')}`;
  };

  it.each(['light', 'dark'] as const)("falls back to the design system's own colors and shadow in %s mode", (mode) => {
    expect(MODERN_MENU_COLORS[mode]).toEqual({
      overlay: flat(mode, '--c-overlay'),
      overlayBorder: flat(mode, '--c-overlay-line'),
      ink: flat(mode, '--c-ink'),
      inkSecondary: flat(mode, '--c-ink-secondary'),
      inkMuted: flat(mode, '--c-ink-muted'),
      hoverBg: flat(mode, '--c-menu-hover-bg'),
      danger: flat(mode, '--c-danger'),
      dangerHover: flat(mode, '--c-menu-danger-hover-bg'),
      divider: flat(mode, '--c-hairline'),
    });
    expect(MENU_SHADOWS[mode]).toBe(tokens[mode]['--c-shadow-overlay']);
  });

  it.each([
    ['darwin', 'macos'],
    ['win32', 'windows'],
    ['linux', 'linux'],
  ] as const)("writes a menu on %s in the design system's font stack for that system", (platform, system) => {
    const { systems } = JSON.parse(fs.readFileSync(new URL('../../../design-system/tokens/tokens.json', import.meta.url), 'utf8')) as { systems: Record<string, Record<string, string>> };
    const model = buildMenuModel(items(1));
    const layout = layoutMenu(model, { x: 10, y: 10, anchorRight: false, workArea: WORK_AREA });
    const html = buildMenuHtml({ model, layout, colors: MODERN_MENU_COLORS.dark, shadow: MENU_SHADOWS.dark, chevronSvg: null, platform });
    const families = (stack: string) => stack.split(',').map((name) => name.trim());
    expect(families(/body\{[^}]*?font-family:([^;}]+)/.exec(html)![1])).toEqual(families(systems[system]['--c-font-ui']));
  });

  it('holds only #rrggbb values in the built-in sets', () => {
    for (const set of [MODERN_MENU_COLORS.dark, MODERN_MENU_COLORS.light]) {
      expect(Object.keys(set).sort()).toEqual(Object.keys(valid).sort());
      for (const value of Object.values(set)) expect(value).toMatch(/^#[0-9a-f]{6}$/i);
    }
  });
});

describe('layoutMenu', () => {
  const chrome = 2 * MENU_METRICS.border + 2 * MENU_METRICS.padding;
  const plain = buildMenuModel(items(4));
  const H = 4 * MENU_METRICS.row + chrome;
  const grow = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x - SIDE, y: r.y - TOP, width: r.width + 2 * SIDE, height: r.height + TOP + BOTTOM });

  it('measures rows, separators and headers at 30, 9 and 28 plus the container chrome', () => {
    const model = buildMenuModel([
      { id: 'h', label: 'H', type: 'header' },
      { id: 'a', label: 'A' },
      { id: 's', label: '', type: 'separator' },
      { id: 'b', label: 'B' },
    ]);
    expect(layoutMenu(model, { x: 10, y: 10, anchorRight: false, workArea: WORK_AREA }).main.height).toBe(28 + 30 + 9 + 30 + chrome);
    expect(chrome).toBe(10);
  });

  it('keeps the visible menu at the click point and grows the window by the room its shadow needs', () => {
    const layout = layoutMenu(plain, { x: 100, y: 200, anchorRight: false, workArea: WORK_AREA });
    expect(layout.main).toEqual({ x: 100, y: 200, width: W, height: H });
    expect(layout.window).toEqual({ x: 88, y: 188, width: W + 24, height: H + 12 + 20 });
  });

  it('flips left and up using the visible rect', () => {
    const layout = layoutMenu(plain, { x: 1800, y: 1000, anchorRight: false, workArea: WORK_AREA });
    expect(layout.main).toEqual({ x: 1800 - W, y: 1000 - H, width: W, height: H });
    expect(layout.window).toEqual(grow(layout.main));
  });

  it('does not flip when only the shadow margin crosses the edge', () => {
    const layout = layoutMenu(plain, { x: 1920 - W, y: 1080 - H, anchorRight: false, workArea: WORK_AREA });
    expect(layout.main).toEqual({ x: 1920 - W, y: 1080 - H, width: W, height: H });
    expect(layout.window.x + layout.window.width).toBe(1920 + SIDE);
  });

  it('anchors the right edge at x in anchorRight mode', () => {
    const layout = layoutMenu(plain, { x: 500, y: 40, anchorRight: true, workArea: WORK_AREA });
    expect(layout.main.x).toBe(500 - W);
    expect(layout.window.x).toBe(500 - W - SIDE);
  });

  it('clamps the visible rect into the work area of any display', () => {
    const secondary = { x: -1920, y: 0, width: 1920, height: 1080 };
    const layout = layoutMenu(plain, { x: -1900, y: 5, anchorRight: true, workArea: secondary });
    expect(layout.main.x).toBe(-1920);
    expect(layout.window.x).toBe(-1920 - SIDE);
    const tall = buildMenuModel(items(60));
    const clamped = layoutMenu(tall, { x: 10, y: 900, anchorRight: false, workArea: WORK_AREA });
    expect(clamped.main.y).toBe(0);
  });

  describe('with a submenu', () => {
    const model: MenuModel = buildMenuModel([
      { id: 'open', label: 'Open' },
      { id: 'with', label: 'Open With', children: items(2) },
      { id: 'close', label: 'Close' },
    ]);
    const mainH = 3 * MENU_METRICS.row + chrome;
    const subH = 2 * MENU_METRICS.row + chrome;
    const overlap = MENU_METRICS.submenuOverlap;

    it('opens to the right, level with its parent row, and grows the union by the room its shadow needs', () => {
      const layout = layoutMenu(model, { x: 100, y: 100, anchorRight: false, workArea: WORK_AREA });
      expect(layout.main).toEqual({ x: 100, y: 100, width: W, height: mainH });
      expect(layout.submenus).toEqual([{ x: 100 + W - overlap, y: 100 + MENU_METRICS.row, width: W, height: subH }]);
      const union = { x: 100, y: 100, width: 2 * W - overlap, height: Math.max(mainH, MENU_METRICS.row + subH) };
      expect(layout.window).toEqual(grow(union));
    });

    it('opens to the left when the right side has no room, without moving the main menu', () => {
      const layout = layoutMenu(model, { x: 1600, y: 100, anchorRight: false, workArea: WORK_AREA });
      expect(layout.main.x).toBe(1600);
      expect(layout.submenus[0].x).toBe(1600 - W + overlap);
      expect(layout.window.x).toBe(1600 - W + overlap - SIDE);
      expect(layout.window.x + layout.window.width).toBe(1600 + W + SIDE);
    });

    it('keeps the submenu inside the bottom of the work area', () => {
      const long = buildMenuModel([{ id: 'a', label: 'A' }, { id: 'p', label: 'P', children: items(4) }, { id: 'b', label: 'B' }]);
      const layout = layoutMenu(long, { x: 100, y: 1080 - mainH, anchorRight: false, workArea: WORK_AREA });
      expect(layout.main.y).toBe(1080 - mainH);
      expect(layout.submenus[0].y + layout.submenus[0].height).toBe(1080);
      expect(layout.submenus[0].y).toBeLessThan(layout.main.y + MENU_METRICS.row);
    });
  });
});

describe('menu width', () => {
  const at = { x: 100, y: 100, anchorRight: false, workArea: WORK_AREA };
  const width = (input: unknown[]) => layoutMenu(buildMenuModel(input), at).main.width;

  it('keeps menus with short labels at the 220 minimum', () => {
    expect(width(items(3))).toBe(220);
    expect(width([{ id: 'r', label: 'Remove from Recents' }, { id: 'c', label: 'Copy Path', iconSvg: ICON }])).toBe(220);
  });

  it('widens a menu whose longest label would be cut off at 220', () => {
    // The label measures 179px at 13px in Inter; the row adds 2 + 8 + 16 + 16 + 8 around it.
    const w = width([
      { id: 'hd', label: 'Local mode', type: 'header' },
      { id: 'signin', label: 'Sign in to start a free Pro trial', iconSvg: ICON },
    ]);
    expect(w).toBeGreaterThanOrEqual(179 + 50);
    expect(w).toBeLessThanOrEqual(260);
  });

  it('measures headers and wide or non-Latin text, and stops at 320 so a long email ellipsizes', () => {
    expect(width([{ id: 'hd', label: 'chris.vautour.long.address@example-company.com (Offline)', type: 'header' }, ...items(1)])).toBe(320);
    expect(width([{ id: 'w', label: 'WWWWWWWWWWWWWWWW' }])).toBeGreaterThan(220);
    expect(width([{ id: 'cjk', label: '连接到远程桌面服务器并打开会话窗口' }])).toBeGreaterThan(220);
  });

  // Measured in Chrome at 13px: in Inter, and in the macOS system font that stands in for it.
  it.each([
    ['Open session', 84, 82],
    ['Sign in to start a free Pro trial', 179, 177],
    ['Copy the connection string to the clipboard', 266, 263],
    ['WWWWWWWW MMMM', 155, 149],
    ['10.0.10.144:44444', 111, 113],
    ['Größe ändern Ü', 98, 96],
    ['Подключиться к удалённому рабочему столу', 292, 288],
    ['Щёлкните мышью', 116, 114],
    ['Ελληνικά γράμματα', 125, 118],
    ['连接到远程桌面服务器', 133, 129],
    ['新しいフォルダー', 103, 102],
    ['새 폴더 만들기', 75, 75],
    ['👨‍👩‍👧 Family 🖥️ 🇨🇦', 99, 97],
  ])('gives "%s" the room it needs and little more', (label, inter, system) => {
    const estimate = estimateTextWidth(label, 13);
    expect(estimate).toBeGreaterThanOrEqual(Math.max(inter, system));
    expect(estimate).toBeLessThanOrEqual(inter * 1.25);
  });

  it('keeps room for the chevron and the space before it', () => {
    const label = 'Copy the connection string to';
    const plain = width([{ id: 'a', label }]);
    expect(width([{ id: 'a', label, children: items(1) }])).toBe(plain + 8 + 16 + 12);
  });

  it('places a wider submenu beside its parent by its own width', () => {
    const model = buildMenuModel([{ id: 'p', label: 'P', children: [{ id: 'c', label: 'Copy the connection string to the clipboard' }] }]);
    const layout = layoutMenu(model, { ...at, x: 1920 - 220 - 100 });
    const sub = layout.submenus[0];
    expect(sub.width).toBeGreaterThan(220);
    // No room on the right for the wider panel, so it opens to the left of the main menu.
    expect(sub.x).toBe(layout.main.x - sub.width + MENU_METRICS.submenuOverlap);
  });
});

describe('buildMenuHtml', () => {
  const render = (input: unknown[], chevronSvg: string | null = null) => {
    const model = buildMenuModel(input);
    const layout = layoutMenu(model, { x: 100, y: 100, anchorRight: false, workArea: WORK_AREA });
    return buildMenuHtml({ model, layout, colors: MODERN_MENU_COLORS.dark, shadow: MENU_SHADOWS.dark, chevronSvg, platform: 'linux' });
  };

  it('escapes labels and never writes ids into the page', () => {
    const html = render([
      { id: 'zz_marker_id', label: '<img src=x onerror=alert(1)>' },
      { id: 'hdr_marker', label: `"quoted" & 'single'`, type: 'header' },
    ]);
    expect(html).toContain('&lt;img src=x onerror=alert(1)&gt;');
    expect(html).not.toContain('<img');
    expect(html).toContain('&quot;quoted&quot; &amp; &#39;single&#39;');
    expect(html).not.toContain('zz_marker_id');
    expect(html).not.toContain('hdr_marker');
    expect(html).toContain('data-i="0"');
  });

  it("draws the design system's Menu: its sizes, corners, font and colors", () => {
    const c = MODERN_MENU_COLORS.dark;
    const html = render(items(2));
    expect(html).toContain(`width:${W}px`);
    expect(html).not.toMatch(/\.m,\.sm\{[^}]*width:/);
    expect(html).toMatch(/\.i\{[^}]*height:30px;margin:0 4px;padding:0 8px;border-radius:8px;gap:8px;font-size:13px;line-height:20px/);
    expect(html).toContain(`.sep{height:1px;margin:4px 0;background:${c.divider}}`);
    expect(html).toMatch(new RegExp(`\\.hd\\{height:28px;[^}]*font-size:12px;font-weight:600;[^}]*color:${c.inkMuted}`));
    expect(html).not.toMatch(/uppercase/);
    expect(html).toContain(`border-radius:10px;box-shadow:${MENU_SHADOWS.dark}`);
    expect(html).toContain(`background:${c.overlay};border:1px solid ${c.overlayBorder};border-radius:10px`);
    expect(html).toMatch(new RegExp(`\\.i\\{[^}]*color:${c.ink};`));
    expect(html).toContain(`.i.o,.i.a{background:${c.hoverBg}}`);
    expect(html).toContain(`.i.d{color:${c.danger}}`);
    expect(html).toContain(`.i.d.a{background:${c.dangerHover}}`);
    expect(html).toContain(`.ic{display:flex;flex-shrink:0;width:16px;height:16px;color:${c.inkMuted}}`);
  });

  it('lights a row by its fill alone, and by a line only where the system takes fills away', () => {
    const [plain, contrast] = render(items(2)).split('@media (forced-colors:active)');
    expect(plain).not.toContain('outline');
    expect(contrast).toContain('.i.a{outline:2px solid Highlight');
    expect(contrast).toContain('.sep{background:CanvasText}');
  });

  it.each([
    ['darwin', '"Inter",-apple-system, BlinkMacSystemFont, sans-serif'],
    ['win32', '"Inter","Segoe UI Variable", "Segoe UI", sans-serif'],
    ['linux', '"Inter",system-ui, "Ubuntu", "Droid Sans", sans-serif'],
  ] as const)("puts %s's own fonts behind Inter", (platform, stack) => {
    const model = buildMenuModel(items(1));
    const layout = layoutMenu(model, { x: 0, y: 0, anchorRight: false, workArea: WORK_AREA });
    const html = buildMenuHtml({ model, layout, colors: MODERN_MENU_COLORS.light, shadow: MENU_SHADOWS.light, chevronSvg: null, platform });
    expect(html).toContain(`font-family:${stack};`);
    // As the app's own pages do it on macOS (tokens/base.css).
    expect(html.includes('-webkit-font-smoothing:antialiased')).toBe(platform === 'darwin');
  });

  it('loads nothing from anywhere', () => {
    expect(render(items(1))).toContain(`content="default-src 'none'; style-src 'unsafe-inline'; script-src 'unsafe-inline'"`);
  });

  it('places the main menu at the shadow margin inside the window, at its own width', () => {
    expect(render(items(1))).toContain(`class="m" role="menu" style="left:${SIDE}px;top:${TOP}px;width:${W}px"`);
  });

  it('gives a submenu its own width', () => {
    const html = render([{ id: 'p', label: 'P', children: [{ id: 'c', label: 'Copy the connection string to the clipboard' }] }]);
    expect(html).toMatch(/class="m" role="menu" style="left:\d+px;top:\d+px;width:220px"/);
    expect(html).toMatch(/class="sm" id="s0" role="menu" style="left:\d+px;top:\d+px;width:(2[3-9]\d|3[01]\d|320)px;display:none"/);
  });

  it('embeds sanitized icons and the submenu chevron', () => {
    const html = render(
      [
        { id: 'a', label: 'A', iconSvg: ICON },
        { id: 'p', label: 'P', children: [{ id: 'c', label: 'C' }] },
      ],
      CLEAN_ICON,
    );
    expect(html).toContain(`<span class="ic">${CLEAN_ICON}</span>`);
    expect(html).toContain(`<span class="ch">${CLEAN_ICON}</span>`);
    expect(html).not.toContain('aria-hidden');
  });
});

describe('the menu page', () => {
  function openPage(input: unknown[]) {
    const model = buildMenuModel(input);
    const layout = layoutMenu(model, { x: 100, y: 100, anchorRight: false, workArea: WORK_AREA });
    const html = buildMenuHtml({ model, layout, colors: MODERN_MENU_COLORS.dark, shadow: MENU_SHADOWS.dark, chevronSvg: null, platform: 'linux' });
    const logs: string[] = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('log', (message: unknown) => logs.push(String(message)));
    const dom = new JSDOM(html, { runScripts: 'dangerously', virtualConsole });
    const { document, KeyboardEvent, MouseEvent } = dom.window;
    return {
      document,
      key: (key: string) => document.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true })),
      mouse: (type: string, target: Element) => target.dispatchEvent(new MouseEvent(type, { bubbles: true, cancelable: true })),
      active: () => document.querySelector('.i.a')?.textContent ?? null,
      results: () => logs.map((m) => selectionFor(m, model.ids)),
      close: () => dom.window.close(),
    };
  }

  const MIXED = [
    { id: 'h', label: 'Header', type: 'header' },
    { id: 'first', label: 'First' },
    { id: 's1', label: '', type: 'separator' },
    { id: 'with', label: 'Open With', children: [{ id: 'ext', label: 'External' }, { id: 'cred', label: 'Credential' }] },
    { id: 's2', label: '', type: 'separator' },
    { id: 'last', label: 'Last', variant: 'danger' },
  ];

  it('shows the whole of a label that is cut off as a tooltip, and none for one that fits', () => {
    const page = openPage([{ id: 'a', label: 'Short' }, { id: 'b', label: 'A label that does not fit' }]);
    const [short, long] = [...page.document.querySelectorAll('.l')] as HTMLElement[];
    Object.defineProperty(long, 'scrollWidth', { value: 400 });
    page.mouse('mouseover', short);
    page.mouse('mouseover', long);
    expect(short.title).toBe('');
    expect(long.title).toBe('A label that does not fit');
    page.close();
  });

  it('dismisses on a mousedown in the transparent margin', () => {
    const page = openPage(MIXED);
    page.mouse('mousedown', page.document.body);
    expect(page.results()).toEqual([null]);
    page.close();
  });

  it('does nothing for a mousedown on a header or separator', () => {
    const page = openPage(MIXED);
    page.mouse('mousedown', page.document.querySelector('.hd')!);
    page.mouse('mousedown', page.document.querySelector('.sep')!);
    expect(page.results()).toEqual([]);
    page.close();
  });

  it('reports the index of the clicked item, which maps back to its id', () => {
    const page = openPage(MIXED);
    page.mouse('mousedown', page.document.querySelectorAll('.m .l')[2]);
    page.mouse('mousedown', page.document.querySelector('#s0 .l')!);
    expect(page.results()).toEqual(['last', 'ext']);
    page.close();
  });

  it('moves with Up, Down, Home and End, skipping separators and headers, and wraps', () => {
    const page = openPage(MIXED);
    expect(page.active()).toBeNull();
    page.key('ArrowDown');
    expect(page.active()).toBe('First');
    page.key('ArrowDown');
    expect(page.active()).toBe('Open With');
    page.key('ArrowDown');
    expect(page.active()).toBe('Last');
    page.key('ArrowDown');
    expect(page.active()).toBe('First');
    page.key('ArrowUp');
    expect(page.active()).toBe('Last');
    page.key('Home');
    expect(page.active()).toBe('First');
    page.key('End');
    expect(page.active()).toBe('Last');
    expect(page.results()).toEqual([]);
    page.close();
  });

  it('starts from the last item on Up', () => {
    const page = openPage(MIXED);
    page.key('ArrowUp');
    expect(page.active()).toBe('Last');
    page.close();
  });

  it('chooses the active item with Enter or Space', () => {
    const page = openPage(MIXED);
    page.key('ArrowDown');
    page.key('Enter');
    page.key('End');
    page.key(' ');
    expect(page.results()).toEqual(['first', 'last']);
    page.close();
  });

  it('opens a submenu with Right, Enter or a hover and closes it with Left', () => {
    const page = openPage(MIXED);
    const sub = page.document.getElementById('s0') as HTMLElement;
    page.key('ArrowDown');
    page.key('ArrowRight');
    expect(sub.style.display).toBe('none');
    page.key('ArrowDown');
    page.key('ArrowRight');
    expect(sub.style.display).toBe('block');
    expect(page.active()).toBe('External');
    page.key('ArrowDown');
    expect(page.active()).toBe('Credential');
    page.key('ArrowDown');
    expect(page.active()).toBe('External');
    page.key('ArrowLeft');
    expect(sub.style.display).toBe('none');
    expect(page.active()).toBe('Open With');
    page.key('Enter');
    expect(sub.style.display).toBe('block');
    page.key('End');
    page.key('Enter');
    expect(page.results()).toEqual(['cred']);
    page.close();
  });

  it('closes a hovered submenu when the keyboard moves off its parent', () => {
    const page = openPage(MIXED);
    const sub = page.document.getElementById('s0') as HTMLElement;
    page.mouse('mouseover', page.document.querySelector('[data-sub="0"]')!);
    expect(sub.style.display).toBe('block');
    page.key('ArrowDown');
    expect(sub.style.display).toBe('none');
    expect(page.active()).toBe('Last');
    page.close();
  });

  it('opens a submenu on hover and highlights hovered rows', () => {
    const page = openPage(MIXED);
    const parent = page.document.querySelector('[data-sub="0"]')!;
    page.mouse('mouseover', parent);
    expect((page.document.getElementById('s0') as HTMLElement).style.display).toBe('block');
    expect(page.active()).toBe('Open With');
    page.mouse('mouseover', page.document.querySelector('#s0 .i')!);
    expect(page.active()).toBe('External');
    page.close();
  });

  it('dismisses on Escape', () => {
    const page = openPage(MIXED);
    page.key('Escape');
    expect(page.results()).toEqual([null]);
    page.close();
  });
});

describe("the menu's opening motion", () => {
  const read = (file: string) => fs.readFileSync(new URL(`../../../design-system/tokens/${file}`, import.meta.url), 'utf8');
  const token = (name: string) => new RegExp(`${name}: ([^;]+);`).exec(read('core.css'))![1];
  const render = (at = { x: 100, y: 100, anchorRight: false }, input: unknown[] = items(2)) => {
    const model = buildMenuModel(input);
    const layout = layoutMenu(model, { ...at, workArea: WORK_AREA });
    return buildMenuHtml({ model, layout, colors: MODERN_MENU_COLORS.dark, shadow: MENU_SHADOWS.dark, chevronSvg: null, platform: 'linux' });
  };
  const load = (html: string) => new JSDOM(html, { runScripts: 'dangerously', virtualConsole: new VirtualConsole() }).window;
  const cornerOf = (html: string, panel: string) => load(html).document.querySelector(panel)!.getAttribute('data-from');
  /** The rules that only apply to someone who has not asked for less motion, and everything else. */
  const split = (html: string) => {
    const moving = html.split('\n').filter((line) => line.startsWith('@media (prefers-reduced-motion:no-preference)'));
    return { moving: moving.join('\n'), still: html.split('\n').filter((line) => !moving.includes(line) && !line.startsWith('@keyframes')).join('\n') };
  };

  it("opens as the app's own menu does: its keyframes, time and easing, on opacity and size alone", () => {
    const popIn = /@keyframes cv-pop-in \{\s*from \{\s*opacity: 0;\s*transform: (scale\([\d.]+\));/.exec(read('parts.css'))![1];
    const html = render();
    expect(html).toContain(`@keyframes pop{from{opacity:0;transform:${popIn}}}`);
    expect(split(html).moving).toContain(`.m,.sm{animation:pop ${token('--c-motion-open')} ${token('--c-ease-out')} backwards}`);
  });

  it('is held at its first frame until the page is told that its window is up', () => {
    expect(split(render()).moving).toContain('body:not(.play) .m{animation-play-state:paused}');
  });

  it('moves nothing for someone who asked for less motion, and never hides the menu from them', () => {
    const { still } = split(render());
    expect(still).not.toMatch(/animation|transition|opacity:/);
  });

  it.each([
    ['below and right of the pointer', { x: 100, y: 100, anchorRight: false }, 'top left'],
    ['hung from its right edge', { x: 900, y: 100, anchorRight: true }, 'top right'],
    ['flipped left and up at the screen corner', { x: 1900, y: 1070, anchorRight: false }, 'bottom right'],
    ['flipped up at the bottom edge', { x: 100, y: 1070, anchorRight: false }, 'bottom left'],
  ])('grows from the pointer when it opens %s', (_case, at, corner) => {
    const html = render(at);
    expect(cornerOf(html, '.m')).toBe(corner);
    expect(html).toContain(`[data-from="${corner}"]{transform-origin:${corner}}`);
  });

  it('grows a side menu from the side its parent is on', () => {
    const withSide = [{ id: 'p', label: 'P', children: items(2) }];
    expect(cornerOf(render({ x: 100, y: 100, anchorRight: false }, withSide), '.sm')).toBe('top left');
    expect(cornerOf(render({ x: 1600, y: 100, anchorRight: false }, withSide), '.sm')).toBe('top right');
  });

  it('starts itself if the app never says the window is up, so a menu is never left unseen', async () => {
    const page = load(render());
    expect(page.document.body.classList.contains('play')).toBe(false);
    await vi.waitFor(() => expect(page.document.body.classList.contains('play')).toBe(true), { timeout: 2000 });
    page.close();
  });

  it('takes keys and clicks before the motion starts', () => {
    const logs: string[] = [];
    const virtualConsole = new VirtualConsole();
    virtualConsole.on('log', (message: unknown) => logs.push(String(message)));
    const { document, KeyboardEvent, MouseEvent, close } = new JSDOM(render(), { runScripts: 'dangerously', virtualConsole }).window;
    expect(document.body.classList.contains('play')).toBe(false);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'ArrowDown', bubbles: true }));
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', bubbles: true }));
    document.querySelectorAll('.i')[1].dispatchEvent(new MouseEvent('mousedown', { bubbles: true }));
    expect(logs).toEqual(['__MENU__:0', '__MENU__:1']);
    close();
  });

  describe('in its window', () => {
    registerMenuHandlers();
    const handler = electron.handlers.get('show_context_menu_popup')!;
    const open = () => {
      electron.windows.length = 0;
      electron.pageScript.mockClear();
      const pending = handler({}, { items: items(1), x: 0, y: 0 }) as Promise<string | null>;
      const win = electron.windows[0];
      const close = async () => {
        win.events.get('blur')!();
        await pending;
      };
      return { win, close };
    };
    /** What the scripts sent to the window do to its page. */
    const played = (win: { url: string }) => {
      const page = load(decodeURIComponent(win.url.replace('data:text/html;charset=utf-8,', '')));
      for (const [code] of electron.pageScript.mock.calls) (page as unknown as { eval(code: string): void }).eval(code);
      const playing = page.document.body.classList.contains('play');
      page.close();
      return playing;
    };

    it('starts the motion when the window shows, not while it is still hidden', async () => {
      font.script = null;
      const { win, close } = open();
      expect(electron.pageScript).not.toHaveBeenCalled();
      win.contentEvents.get('did-finish-load')!();
      expect(win.shown).toBe(true);
      expect(played(win)).toBe(true);
      await close();
    });

    it('does not wait for the motion to start before showing', async () => {
      font.script = null;
      electron.pageScript.mockReturnValueOnce(new Promise(() => undefined));
      const { win, close } = open();
      win.contentEvents.get('did-finish-load')!();
      expect(win.shown).toBe(true);
      await close();
    });

    it('closes the moment an item is chosen', async () => {
      font.script = null;
      const { win } = open();
      win.contentEvents.get('did-finish-load')!();
      win.contentEvents.get('console-message')!({ message: '__MENU__:0' });
      expect(win.closed).toBe(true);
    });
  });
});

describe('show_context_menu_popup', () => {
  registerMenuHandlers();
  const handler = electron.handlers.get('show_context_menu_popup')!;
  const show = (args: unknown) => handler({}, args) as Promise<string | null>;
  const lastWindow = () => electron.windows[electron.windows.length - 1];
  const pageHtml = () => decodeURIComponent(lastWindow().url.replace('data:text/html;charset=utf-8,', ''));

  beforeEach(() => {
    electron.windows.length = 0;
    electron.pageScript.mockClear();
    font.load.mockClear();
    font.script = null;
  });

  describe('its font', () => {
    const open = () => {
      const pending = show({ items: items(1), x: 0, y: 0 });
      const win = lastWindow();
      win.contentEvents.get('did-navigate')!();
      win.contentEvents.get('did-finish-load')!();
      const close = async () => {
        win.events.get('blur')!();
        await pending;
      };
      return { win, close };
    };

    it('shows right away in the system font, and asks for the font again, while it has not arrived', async () => {
      const { win, close } = open();
      expect(win.shown).toBe(true);
      expect(electron.pageScript.mock.calls.flat().filter((code) => code.includes('FontFace') || code === 'add the font')).toEqual([]);
      expect(font.load).toHaveBeenCalledTimes(1);
      await close();
    });

    it('hands the font to the page and shows the menu once text can use it', async () => {
      font.script = 'add the font';
      let arrived: (value: unknown) => void = () => undefined;
      electron.pageScript.mockReturnValueOnce(new Promise((resolve) => (arrived = resolve)));
      const { win, close } = open();
      expect(electron.pageScript).toHaveBeenCalledWith('add the font');
      expect(win.shown).toBe(false);
      arrived(true);
      await vi.waitFor(() => expect(win.shown).toBe(true));
      expect(font.load).not.toHaveBeenCalled();
      await close();
    });

    it('shows the menu when the font fails, and when it takes too long', async () => {
      font.script = 'add the font';
      electron.pageScript.mockRejectedValueOnce(new Error('bad font'));
      const failed = open();
      await vi.waitFor(() => expect(failed.win.shown).toBe(true));
      expect(warn).toHaveBeenCalled();
      await failed.close();

      vi.useFakeTimers();
      electron.pageScript.mockReturnValueOnce(new Promise(() => undefined));
      const slow = open();
      await vi.advanceTimersByTimeAsync(149);
      expect(slow.win.shown).toBe(false);
      await vi.advanceTimersByTimeAsync(1);
      expect(slow.win.shown).toBe(true);
      vi.useRealTimers();
      await slow.close();
    });
  });

  it('sizes the window as the visible menu and its shadow, at the zoomed click point', async () => {
    const pending = show({ items: items(3), x: 100, y: 40, theme: 'dark' });
    const win = lastWindow();
    const H = 3 * MENU_METRICS.row + 10;
    // content origin (50, 60) + CSS point x zoom 1.25
    expect(win.options).toMatchObject({ x: 175 - SIDE, y: 110 - TOP, width: W + 2 * SIDE, height: H + TOP + BOTTOM, transparent: true, frame: false, hasShadow: false });
    expect(electron.screen.getDisplayNearestPoint).toHaveBeenCalledWith({ x: 175, y: 110 });
    win.contentEvents.get('did-finish-load')!();
    expect(win.shown).toBe(true);
    win.contentEvents.get('console-message')!({ message: '__MENU__:2' });
    await expect(pending).resolves.toBe('item_2');
    expect(win.closed).toBe(true);
  });

  it('resolves a margin click to null and closes the popup', async () => {
    const pending = show({ items: items(2), x: 0, y: 0 });
    lastWindow().contentEvents.get('console-message')!({ message: '__MENU__:dismiss' });
    await expect(pending).resolves.toBeNull();
    expect(lastWindow().closed).toBe(true);
  });

  it('ignores other page logs and resolves null on blur', async () => {
    const pending = show({ items: items(2), x: 0, y: 0 });
    lastWindow().contentEvents.get('console-message')!({ message: 'unrelated' });
    expect(lastWindow().closed).toBe(false);
    lastWindow().events.get('blur')!();
    await expect(pending).resolves.toBeNull();
  });

  it('resolves null when the page fails to load', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const pending = show({ items: items(1), x: 0, y: 0 });
    lastWindow().contentEvents.get('did-fail-load')!({}, -2, 'failed');
    await expect(pending).resolves.toBeNull();
  });

  it('renders escaped labels, sanitized icons and the validated colors', async () => {
    const pending = show({
      items: [{ id: 'danger_id', label: '<b>Delete</b>', variant: 'danger', iconSvg: ICON }],
      x: 0,
      y: 0,
      theme: 'light',
      colors: { ...MODERN_MENU_COLORS.dark, danger: '#abcdef', dangerHover: 'not a color' },
      submenuIconSvg: '<svg onload="x"></svg>',
    });
    const html = pageHtml();
    expect(html).toContain('&lt;b&gt;Delete&lt;/b&gt;');
    expect(html).not.toContain('danger_id');
    expect(html).toContain(CLEAN_ICON);
    expect(html).toContain('.i.d{color:#abcdef}');
    expect(html).toContain(`.i.d.a{background:${MODERN_MENU_COLORS.light.dangerHover}}`);
    lastWindow().events.get('blur')!();
    await pending;
  });

  it.each([
    ['no payload', undefined],
    ['a non-finite x', { items: items(1), x: Number.NaN, y: 0 }],
    ['a string y', { items: items(1), x: 0, y: '5' }],
    ['items that are not a list', { items: 'x', x: 0, y: 0 }],
    ['no valid items', { items: [{ id: 'bad id', label: 'x' }], x: 0, y: 0 }],
  ])('returns null without a window for %s', async (_label, args) => {
    await expect(show(args)).resolves.toBeNull();
    expect(electron.windows).toHaveLength(0);
  });
});
