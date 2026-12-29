import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll } from 'vitest';

type Control = { tag: string; text?: string; title?: string; aria?: string; pressed?: string; type?: string; placeholder?: string; textStartsWith?: string };
type MenuEntry = { kind: string; label?: string; accelerator?: string; children?: MenuEntry[] };
type Inventory = { screen: string; kind: 'controls' | 'menu'; items: (Control | MenuEntry)[]; probes?: Record<string, boolean> };
type Delta = { screen: string; reason: string; changes: { remove?: Control[]; insert?: Control[]; insertBefore?: Control; insertWhen?: string; reason?: string }[] };

// The harness is plain .mjs without type declarations.
const inv = (await import('../verify/lib/inventory.mjs' as string)) as {
  compareInventory(before: Inventory, after: Inventory, deltas?: Delta[]): { ok: boolean; lines: string[] };
  normalizeInventory(inv: Inventory, opts?: { vaultDirs?: string[] }): Inventory;
  normalizeText(text: string, opts?: { vaultDirs?: string[] }): string;
  extractControlsInPage(arg: { roots: unknown[] | null; probes: string[] }): { rootsFound: number; items: Control[]; probes: Record<string, boolean> };
  readMenuInPage(): MenuEntry[] | null;
};
type FakePage = { url(): string; evaluate(fn: unknown): Promise<unknown> };
const flows = (await import('../verify/lib/restyle-flows.mjs' as string)) as {
  lookSettings(mode: string, env: Record<string, string | undefined>): Record<string, unknown>;
  launchInMode(ctx: { launchDevice(name: string, opts: Record<string, unknown>): Promise<unknown> }, prefix: string, mode: string, opts?: Record<string, unknown>): Promise<unknown>;
  drawnInModeInPage(mode: string): boolean;
  iconPackAttributes(device: { name: string; page: FakePage; app: { windows(): FakePage[] } }): Promise<Record<string, string | null>>;
};
const data = (await import('../verify/lib/restyle-data.mjs' as string)) as {
  expandFolderInPage(arg: { folder: string; child: string; twistie: string }): string;
};
const capture = (await import('../verify/lib/window-capture.mjs' as string)) as { windowRole(url: string, origin: string): string };

const controls = (screen: string, items: Control[], probes?: Record<string, boolean>): Inventory => ({ screen, kind: 'controls', items, ...(probes ? { probes } : {}) });
const menu = (screen: string, items: MenuEntry[]): Inventory => ({ screen, kind: 'menu', items });

const HEADER: Control[] = [
  { tag: 'button', title: 'Hide sidebar (Ctrl+B)', aria: 'Hide sidebar' },
  { tag: 'button', title: 'Unpin sidebar so it auto-hides (Ctrl+Shift+B)', aria: 'Unpin sidebar', pressed: 'true' },
  { tag: 'button', text: 'Acme Infrastructure', title: '<vault-path>' },
  { tag: 'button', title: 'Show favorites only' },
  { tag: 'input', type: 'text', placeholder: 'Search entries...' },
  { tag: 'button' },
];

describe('compareInventory: controls', () => {
  it('passes identical lists', () => {
    const res = inv.compareInventory(controls('s', HEADER), controls('s', HEADER));
    expect(res).toEqual({ ok: true, lines: [] });
  });

  it('fails a removed, an added, a reordered and a relabeled control', () => {
    const removed = inv.compareInventory(controls('s', HEADER), controls('s', HEADER.slice(1)));
    expect(removed.ok).toBe(false);
    expect(removed.lines).toEqual([`missing    ${JSON.stringify(HEADER[0])}`]);
    const added = inv.compareInventory(controls('s', HEADER), controls('s', [...HEADER, { tag: 'button', title: 'Command palette' }]));
    expect(added.lines).toEqual(['unexpected {"tag":"button","title":"Command palette"}']);
    const reordered = inv.compareInventory(controls('s', HEADER), controls('s', [HEADER[1], HEADER[0], ...HEADER.slice(2)]));
    expect(reordered.ok).toBe(false);
    const relabeled = inv.compareInventory(controls('s', HEADER), controls('s', [{ ...HEADER[0], title: 'Close sidebar' }, ...HEADER.slice(1)]));
    expect(relabeled.ok).toBe(false);
    expect(relabeled.lines.join('\n')).toContain('Close sidebar');
  });

  it('fails a changed tag, type or placeholder', () => {
    expect(inv.compareInventory(controls('s', HEADER), controls('s', [{ ...HEADER[0], tag: 'div' }, ...HEADER.slice(1)])).ok).toBe(false);
    const search = HEADER.map((c) => (c.tag === 'input' ? { ...c, type: 'search' } : c));
    expect(inv.compareInventory(controls('s', HEADER), controls('s', search)).ok).toBe(false);
    const placeholder = HEADER.map((c) => (c.tag === 'input' ? { ...c, placeholder: 'Search' } : c));
    expect(inv.compareInventory(controls('s', HEADER), controls('s', placeholder)).ok).toBe(false);
  });

  it('allows an aria-label, a title or a pressed state added where the reference had none', () => {
    const named = HEADER.map((c, i) => (i === 5 ? { ...c, aria: 'Expand Production', title: 'Expand Production' } : i === 3 ? { ...c, pressed: 'false', aria: 'Show favorites only' } : c));
    expect(inv.compareInventory(controls('s', HEADER), controls('s', named))).toEqual({ ok: true, lines: [] });
    const changedTitle = HEADER.map((c, i) => (i === 3 ? { ...c, title: 'Favorites' } : c));
    expect(inv.compareInventory(controls('s', HEADER), controls('s', changedTitle)).ok).toBe(false);
    const droppedPressed = HEADER.map((c, i) => (i === 1 ? { ...c, pressed: undefined } : c));
    expect(inv.compareInventory(controls('s', HEADER), controls('s', droppedPressed)).ok).toBe(false);
  });

  it('compares CSS-uppercase reference text without case, and only that', () => {
    const before = controls('s', [{ tag: 'h2', text: 'RECENT VAULTS' }, { tag: 'div', text: 'PRODUCTION', title: 'Production' }]);
    const after = controls('s', [{ tag: 'h2', text: 'Recent Vaults' }, { tag: 'div', text: 'Production', title: 'Production' }]);
    expect(inv.compareInventory(before, after).ok).toBe(true);
    expect(inv.compareInventory(controls('s', [{ tag: 'button', text: 'Save' }]), controls('s', [{ tag: 'button', text: 'SAVE' }])).ok).toBe(false);
  });
});

describe('compareInventory: menus', () => {
  const PLUS: MenuEntry[] = [
    { kind: 'item', label: 'Quick Connect' },
    { kind: 'separator' },
    { kind: 'header', label: 'LOCAL SHELL' },
    { kind: 'item', label: 'Home Directory' },
    { kind: 'submenu', label: 'Open With', children: [{ kind: 'item', label: 'Open External' }] },
  ];

  it('ignores the case of headers but not of items', () => {
    const after = PLUS.map((e) => (e.kind === 'header' ? { ...e, label: 'Local Shell' } : e));
    expect(inv.compareInventory(menu('m', PLUS), menu('m', after)).ok).toBe(true);
    const item = PLUS.map((e) => (e.label === 'Home Directory' ? { ...e, label: 'HOME DIRECTORY' } : e));
    expect(inv.compareInventory(menu('m', PLUS), menu('m', item)).ok).toBe(false);
  });

  it('fails a missing separator, a moved item and a changed submenu', () => {
    expect(inv.compareInventory(menu('m', PLUS), menu('m', PLUS.filter((e) => e.kind !== 'separator'))).ok).toBe(false);
    expect(inv.compareInventory(menu('m', PLUS), menu('m', [PLUS[3], ...PLUS.filter((_, i) => i !== 3)])).ok).toBe(false);
    const sub = PLUS.map((e) => (e.kind === 'submenu' ? { ...e, children: [] } : e));
    expect(inv.compareInventory(menu('m', PLUS), menu('m', sub)).ok).toBe(false);
  });

  it('expects a change made on purpose, and fails when the menu does not show it', () => {
    const before = menu('m', [{ kind: 'separator' }, { kind: 'item', label: 'Delete 2 items' }]);
    const after = menu('m', [{ kind: 'header', label: '2 items selected' }, { kind: 'item', label: 'Delete 2 items' }]);
    const deltas = [{ screen: 'm', reason: 'says how many', changes: [{ remove: [{ kind: 'separator' }], insert: [{ kind: 'header', label: '2 items selected' }] }] }];
    expect(inv.compareInventory(before, after).ok).toBe(false);
    expect(inv.compareInventory(before, after, deltas).ok).toBe(true);
    expect(inv.compareInventory(before, before, deltas).ok).toBe(false);
  });

  it('compares accelerators of the application menu', () => {
    const app: MenuEntry[] = [{ kind: 'submenu', label: 'File', children: [{ kind: 'item', label: 'Open Vault...', accelerator: 'CmdOrCtrl+O' }] }];
    const changed: MenuEntry[] = [{ kind: 'submenu', label: 'File', children: [{ kind: 'item', label: 'Open Vault...', accelerator: 'CmdOrCtrl+P' }] }];
    expect(inv.compareInventory(menu('a', app), menu('a', app)).ok).toBe(true);
    expect(inv.compareInventory(menu('a', app), menu('a', changed)).ok).toBe(false);
  });
});

describe('normalization', () => {
  it('turns times ago, sync states, ports, emails and the vault folder into tokens on both sides', () => {
    const before = controls('s', [
      { tag: 'button', title: 'Up to date. Last synced 4 seconds ago', aria: 'Sync: Up to date' },
      { tag: 'button', text: 'Acme Infrastructure /tmp/cv-4f4fcc/vaults', title: '/tmp/cv-4f4fcc/vaults/Acme Infrastructure.conduit' },
      { tag: 'span', title: 'connect ECONNREFUSED 127.0.0.1:1' },
      { tag: 'button', text: 'Intranet Status 21m ago' },
    ]);
    const after = controls('s', [
      { tag: 'button', title: '1 change not yet synced. Last synced 1 second ago', aria: 'Sync: 1 change not yet synced' },
      { tag: 'button', text: 'Acme Infrastructure /Users/me/run/vaults', title: '/Users/me/run/vaults/Acme Infrastructure.conduit' },
      { tag: 'span', title: 'connect ECONNREFUSED 127.0.0.1:61234' },
      { tag: 'button', text: 'Intranet Status Just now' },
    ]);
    const a = inv.normalizeInventory(before);
    const b = inv.normalizeInventory(after, { vaultDirs: ['/Users/me/run/vaults'] });
    expect(a.items).toEqual(b.items);
    expect(a.items[0]).toEqual({ tag: 'button', title: '<sync-state>. Last synced <ago>', aria: 'Sync: <sync-state>' });
    expect(a.items[1]).toEqual({ tag: 'button', text: 'Acme Infrastructure <vault-dir>', title: '<vault-path>' });
    expect(inv.compareInventory(a, b).ok).toBe(true);
    expect(inv.normalizeText('verify-20260928-163143-c62375-1@conduit.local')).toBe('<user-email>');
  });

  it('is idempotent and keeps only the compared fields', () => {
    const raw = controls('s', [{ tag: 'select', text: 'Off On', value: '0', options: ['Off', 'On'], disabled: true } as unknown as Control]);
    const once = inv.normalizeInventory(raw);
    expect(once.items).toEqual([{ tag: 'select', text: 'Off On' }]);
    expect(inv.normalizeInventory(once)).toEqual(once);
  });
});

const APPEARANCE_BEFORE: Control[] = [
  { tag: 'button', text: 'Account' },
  { tag: 'label', text: 'Platform Theme' },
  { tag: 'button', text: 'Default Conduit Classic' },
  { tag: 'button', text: 'macOS Tahoe Liquid Glass' },
  { tag: 'button', text: '— ☐ ✕ Windows 11 Fluent Design' },
  { tag: 'button', text: 'Ubuntu GNOME / Libadwaita' },
  { tag: 'label', text: 'Color Scheme' },
  { tag: 'button', text: 'Ocean' },
  { tag: 'button', text: 'Ember' },
  { tag: 'label', text: 'Brightness' },
];
const PACK_SECTION: Control[] = [
  { tag: 'label', text: 'Icon pack' },
  { tag: 'button', text: 'Lucide Default Clean line icons · ISC' },
  { tag: 'button', text: 'Phosphor Soft, rounded icons · MIT' },
  { tag: 'button', text: 'Hugeicons Rounded line icons · MIT' },
  { tag: 'button', text: 'Material Symbols Google Material icons · Apache 2.0' },
  { tag: 'button', text: 'Fluent Windows 11 icons · MIT' },
  { tag: 'button', text: 'Tabler (Classic) The classic Conduit icons · MIT' },
];
const PROBE = '[data-cv-appearance="icon-pack"]';
const appearanceAfter = (withPacks: boolean): Control[] => [
  { tag: 'button', text: 'Account' },
  ...(withPacks ? PACK_SECTION : []),
  { tag: 'label', text: 'Color Scheme' },
  { tag: 'button', text: 'Modern' },
  { tag: 'button', text: 'Ocean' },
  { tag: 'button', text: 'Ember' },
  { tag: 'label', text: 'Brightness' },
];

describe('compareInventory: changes made on purpose', () => {
  const deltas: Delta[] = [{
    screen: 'settings-appearance',
    reason: 'the platform themes became the icon pack picker',
    changes: [
      { reason: 'the Icon pack section takes the place of the themes', remove: APPEARANCE_BEFORE.slice(1, 6), insert: PACK_SECTION.map((c, i) => (i === 0 ? c : { tag: c.tag, textStartsWith: c.text!.split(' ')[0] })) },
      { reason: 'Modern is the first scheme card', insertBefore: { tag: 'button', text: 'Ocean' }, insert: [{ tag: 'button', text: 'Modern' }] },
    ],
  }];

  it('passes the Appearance tab with the Icon pack section in the Platform Theme slot', () => {
    const res = inv.compareInventory(controls('settings-appearance', APPEARANCE_BEFORE), controls('settings-appearance', appearanceAfter(true), { [PROBE]: true }), deltas);
    expect(res).toEqual({ ok: true, lines: [] });
  });

  it('fails the Appearance tab without the Icon pack section', () => {
    const res = inv.compareInventory(controls('settings-appearance', APPEARANCE_BEFORE), controls('settings-appearance', appearanceAfter(false)), deltas);
    expect(res.ok).toBe(false);
    expect(res.lines).toContain(`missing    ${JSON.stringify({ tag: 'label', text: 'Icon pack' })}`);
    const labelOnly = appearanceAfter(true).filter((c) => !PACK_SECTION.slice(1).includes(c));
    expect(inv.compareInventory(controls('settings-appearance', APPEARANCE_BEFORE), controls('settings-appearance', labelOnly), deltas).ok).toBe(false);
  });

  it('fails a reordered section, a missing Modern card, an extra control and a kept Platform Theme block', () => {
    const before = controls('settings-appearance', APPEARANCE_BEFORE);
    const reordered = appearanceAfter(true).map((c) => (c.text?.startsWith('Hugeicons') ? { ...c, text: 'Fluent Windows 11 icons · MIT' } : c.text?.startsWith('Fluent') ? { ...c, text: 'Hugeicons Rounded line icons · MIT' } : c));
    expect(inv.compareInventory(before, controls('settings-appearance', reordered), deltas).ok).toBe(false);
    const noModern = appearanceAfter(true).filter((c) => c.text !== 'Modern');
    expect(inv.compareInventory(before, controls('settings-appearance', noModern), deltas).ok).toBe(false);
    const extra = [...appearanceAfter(true), { tag: 'label', text: 'Density' }];
    expect(inv.compareInventory(before, controls('settings-appearance', extra), deltas).ok).toBe(false);
    const platformKept = [...APPEARANCE_BEFORE];
    expect(inv.compareInventory(before, controls('settings-appearance', platformKept), deltas).ok).toBe(false);
  });

  it('expects the inserted controls of a change with insertWhen exactly when its probe matched', () => {
    const probed: Delta[] = [{ screen: 'settings-appearance', reason: 'probe', changes: [{ reason: 'probe', remove: APPEARANCE_BEFORE.slice(1, 6), insertWhen: PROBE, insert: PACK_SECTION }, deltas[0].changes[1]] }];
    const before = controls('settings-appearance', APPEARANCE_BEFORE);
    expect(inv.compareInventory(before, controls('settings-appearance', appearanceAfter(true), { [PROBE]: true }), probed).ok).toBe(true);
    expect(inv.compareInventory(before, controls('settings-appearance', appearanceAfter(false), { [PROBE]: false }), probed).ok).toBe(true);
    expect(inv.compareInventory(before, controls('settings-appearance', appearanceAfter(true), { [PROBE]: false }), probed).ok).toBe(false);
    expect(inv.compareInventory(before, controls('settings-appearance', appearanceAfter(false), { [PROBE]: true }), probed).ok).toBe(false);
  });

  it('applies deltas only to their screen', () => {
    const res = inv.compareInventory(controls('settings-general', APPEARANCE_BEFORE), controls('settings-general', appearanceAfter(false), { [PROBE]: false }), deltas);
    expect(res.ok).toBe(false);
  });

  it('reports a delta whose removed controls are not in the reference', () => {
    const res = inv.compareInventory(controls('settings-appearance', APPEARANCE_BEFORE.slice(2)), controls('settings-appearance', appearanceAfter(false), { [PROBE]: false }), deltas);
    expect(res.ok).toBe(false);
    expect(res.lines[0]).toMatch(/does not apply/);
  });
});

describe('extraction in the page', () => {
  beforeAll(() => {
    Object.defineProperty(HTMLElement.prototype, 'innerText', {
      configurable: true,
      get(this: HTMLElement) { return (this.textContent ?? '').replace(/\s+/g, ' ').trim(); },
    });
    Element.prototype.getClientRects = function (this: Element) {
      return (this.closest('[hidden]') ? [] : [{ x: 0, y: 0, width: 10, height: 10 }]) as unknown as DOMRectList;
    };
  });
  beforeEach(() => { document.body.innerHTML = ''; });

  it('records controls, headings, labels and titled elements in document order with their fields', () => {
    document.body.innerHTML = `<div id="panel"><h2>Settings</h2><button aria-label="Close" title="Close (Esc)"><svg aria-label="x"></svg></button>
      <label>Master Password</label><input type="password" placeholder="Enter master password">
      <button aria-pressed="true" title="Pin">p</button><span title="connected"></span><div>plain</div><button hidden>gone</button>
      <select aria-label="Lock"><option>Off</option>
      <option>After 5 minutes</option></select></div><button>outside</button>`;
    const res = inv.extractControlsInPage({ roots: ['#panel'], probes: ['#panel', '.missing'] });
    expect(res.items.map((i) => ({ ...i, options: undefined, value: undefined })).map((i) => JSON.parse(JSON.stringify(i)))).toEqual([
      { tag: 'h2', text: 'Settings' },
      { tag: 'button', title: 'Close (Esc)', aria: 'Close' },
      { tag: 'svg', aria: 'x' },
      { tag: 'label', text: 'Master Password' },
      { tag: 'input', type: 'password', placeholder: 'Enter master password' },
      { tag: 'button', text: 'p', title: 'Pin', pressed: 'true' },
      { tag: 'span', title: 'connected' },
      { tag: 'select', text: 'Off After 5 minutes', aria: 'Lock' },
    ]);
    expect(res.probes).toEqual({ '#panel': true, '.missing': false });
  });

  it("leaves nested controls out of a label's text and never records the root itself", () => {
    document.body.innerHTML = `<div id="d" aria-label="Recently deleted"><label><input type="checkbox">Show items deleted more than 30 days ago</label>
      <label><span>Resolution</span><select><option>Match Window</option><option>1920 x 1080</option></select></label>
      <label>Password <button title="Show">Show</button></label></div>`;
    const res = inv.extractControlsInPage({ roots: ['#d'], probes: [] });
    expect(res.items.filter((i) => i.tag === 'label').map((i) => i.text)).toEqual(['Show items deleted more than 30 days ago', 'Resolution', 'Password']);
    expect(res.items.some((i) => i.aria === 'Recently deleted')).toBe(false);
  });

  it('resolves last and around roots', () => {
    document.body.innerHTML = `<div data-dialog-content><button>First</button></div><div data-dialog-content><button>Top</button></div>
      <div id="ai"><header><button title="Switch engine">E</button><button title="New conversation">+</button></header><div><textarea aria-label="Terminal input"></textarea></div></div>
      <textarea aria-label="Terminal input"></textarea>`;
    expect(inv.extractControlsInPage({ roots: [{ last: '[data-dialog-content]' }], probes: [] }).items).toEqual([{ tag: 'button', text: 'Top' }]);
    const ai = inv.extractControlsInPage({ roots: [{ around: ['button[title="Switch engine"]', 'button[title="New conversation"]', 'textarea[aria-label="Terminal input"]'] }], probes: [] });
    expect(ai.items.map((i) => i.tag)).toEqual(['button', 'button', 'textarea']);
    expect(inv.extractControlsInPage({ roots: ['#nothing'], probes: [] }).rootsFound).toBe(0);
  });

  it('takes the dialog on the highest layer as the last root, whatever the document order', () => {
    document.body.innerHTML = `<div id="root"><div data-cv-layer="sync" style="z-index: 60"><div data-dialog-content><button>Done</button></div></div></div>
      <div data-cv-layer="base" style="z-index: 50"><div data-dialog-content><button>Save</button></div></div>`;
    expect(inv.extractControlsInPage({ roots: [{ last: '[data-dialog-content]' }], probes: [] }).items).toEqual([{ tag: 'button', text: 'Done' }]);
  });
});

describe('popup menu reader', () => {
  afterEach(() => { document.body.innerHTML = ''; });

  const EXPECTED: MenuEntry[] = [
    { kind: 'item', label: 'Open Session' },
    { kind: 'submenu', label: 'Open With', children: [{ kind: 'item', label: 'Open External' }, { kind: 'item', label: 'Open with Credential…' }] },
    { kind: 'separator' },
    { kind: 'header', label: 'Local Shell' },
    { kind: 'item', label: 'Delete' },
  ];

  it('no longer reads the menu markup from before the restyle', () => {
    document.body.innerHTML = `<div class="m" style="width:210px"><div class="i"><svg><path d="M0"/></svg><span>Open Session</span></div>
      <div class="i" data-submenu="open_with"><svg></svg><span style="flex:1">Open With</span><svg></svg></div></div>
      <div class="sm" data-for="open_with"><div class="i"><span>Open External</span></div></div><script>1</script>`;
    expect(inv.readMenuInPage()).toBeNull();
  });

  it('reads the menu markup, icons ignored', () => {
    document.body.innerHTML = `<div class="m" role="menu"><div class="i" role="menuitem" data-i="0"><span class="ic"><svg></svg></span><span class="l">Open Session</span></div>
      <div class="i" role="menuitem" aria-haspopup="menu" data-sub="0"><span class="ic"></span><span class="l">Open With</span><span class="ch"></span></div>
      <div class="sep" role="separator"></div><div class="hd" role="presentation">Local Shell</div>
      <div class="i d" role="menuitem" data-i="1"><span class="ic"><svg></svg></span><span class="l">Delete</span></div></div>
      <div class="sm" id="s0" role="menu" style="display:none"><div class="i" role="menuitem" data-i="2"><span class="l">Open External</span></div><div class="i" role="menuitem" data-i="3"><span class="l">Open with Credential…</span></div></div>`;
    expect(inv.readMenuInPage()).toEqual(EXPECTED);
  });
});

describe('expanding a tree folder', () => {
  const row = (twistie: string) => `<div data-sidebar-panel><div class="row">${twistie}<span>Production</span><span>3</span></div>
    <div><button title="New Entry (Ctrl+E)"></button></div></div>`;
  // jsdom has no layout, so every element would look hidden to the "already expanded" check.
  const clientRects = Element.prototype.getClientRects;
  beforeAll(() => { Element.prototype.getClientRects = function () { return [{}] as unknown as DOMRectList; }; });
  afterEach(() => { document.body.innerHTML = ''; });
  afterAll(() => { Element.prototype.getClientRects = clientRects; });

  function clicks(html: string): { result: string; clicked: string[] } {
    document.body.innerHTML = html;
    const clicked: string[] = [];
    document.querySelectorAll('button').forEach((b) => b.addEventListener('click', () => clicked.push(b.outerHTML)));
    const result = data.expandFolderInPage({ folder: 'Production', child: 'db-01', twistie: '[data-cv-tree-twistie]' });
    return { result, clicked };
  }

  it('clicks the hooked twistie, which now carries a name', () => {
    const { result, clicked } = clicks(row('<button data-cv-tree-twistie aria-label="Expand" title="Expand"></button>'));
    expect(result).toBe('clicked');
    expect(clicked).toEqual(['<button data-cv-tree-twistie="" aria-label="Expand" title="Expand"></button>']);
  });

  it('no longer takes the unnamed button of markup without the hook', () => {
    const { result, clicked } = clicks(row('<button></button>'));
    expect(result).toBe('no toggle for Production');
    expect(clicked).toEqual([]);
  });

  it('reports a folder without a twistie', () => {
    expect(clicks(row('')).result).toBe('no toggle for Production');
  });
});

describe('the reference look', () => {
  it('pins Ocean, Tabler and the migration version only when recording', () => {
    expect(flows.lookSettings('dark', {})).toEqual({ theme: 'dark' });
    expect(flows.lookSettings('light', { CONDUIT_RESTYLE_REFERENCE_LOOK: '1' })).toEqual({ theme: 'light', color_scheme: 'ocean', icon_pack: 'tabler', appearance_version: 2 });
  });
});

describe('the mode of a restyle device', () => {
  const matchMedia = window.matchMedia;
  const emulate = (mode: string) => {
    window.matchMedia = ((q: string) => ({ matches: q === `(prefers-color-scheme: ${mode})` })) as unknown as typeof window.matchMedia;
  };
  afterEach(() => {
    window.matchMedia = matchMedia;
    document.documentElement.className = '';
  });

  it('launches with the system mode emulated as the mode, unless a caller sets it', async () => {
    const launched: [string, Record<string, unknown>][] = [];
    const ctx = {
      launchDevice: async (name: string, opts: Record<string, unknown>) => {
        launched.push([name, opts]);
        return { name, page: { evaluate: async () => true } };
      },
    };
    await flows.launchInMode(ctx, 'rsc', 'dark', { settings: { theme: 'system' } });
    await flows.launchInMode(ctx, 'rsc', 'light', { colorScheme: null });
    expect(launched.map(([name, o]) => [name, o.colorScheme, (o.settings as { theme: string }).theme])).toEqual([['rsc-d', 'dark', 'system'], ['rsc-l', null, 'light']]);
  });

  it('is drawn in a mode only when the page and the emulated system mode both say so', () => {
    document.documentElement.className = 'dark';
    emulate('dark');
    expect(flows.drawnInModeInPage('dark')).toBe(true);
    emulate('light');
    expect(flows.drawnInModeInPage('dark')).toBe(false);
    document.documentElement.className = 'light';
    expect(flows.drawnInModeInPage('light')).toBe(true);
    expect(flows.drawnInModeInPage('dark')).toBe(false);
  });
});

describe('app windows and web sessions', () => {
  const DEV = 'http://localhost:54798';
  const page = (url: string, pack: string | null): FakePage => ({ url: () => url, evaluate: async () => pack });

  it('takes only pages of the dev server for the app windows', () => {
    expect(capture.windowRole(`${DEV}/`, DEV)).toBe('main');
    expect(capture.windowRole(`${DEV}/?view=main#x`, DEV)).toBe('main');
    expect(capture.windowRole(`${DEV}/overlay.html`, DEV)).toBe('overlay');
    expect(capture.windowRole(`${DEV}/picker.html`, DEV)).toBe('picker');
    expect(capture.windowRole(`${DEV}/another-page.html`, DEV)).toBe('other');
    expect(capture.windowRole('data:text/html;charset=utf-8,<menu>', DEV)).toBe('menu');
    expect(capture.windowRole('http://127.0.0.1:54803/', DEV)).toBe('other');
    expect(capture.windowRole('http://localhost:547980/', DEV)).toBe('other');
  });

  it('reads the main window from device.page, never from a web session page at the root of its own origin', async () => {
    const main = page(`${DEV}/`, 'lucide');
    const device = { name: 'd', page: main, app: { windows: () => [main, page('http://127.0.0.1:54803/', null), page(`${DEV}/overlay.html`, 'lucide')] } };
    expect(await flows.iconPackAttributes(device)).toEqual({ main: 'lucide', overlay: 'lucide' });
    const picker = { ...device, app: { windows: () => [page('http://127.0.0.1:54803/', null), main, page(`${DEV}/picker.html`, 'hugeicons')] } };
    expect(await flows.iconPackAttributes(picker)).toEqual({ main: 'lucide', picker: 'hugeicons' });
  });
});
