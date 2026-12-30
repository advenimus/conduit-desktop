// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import type { Root } from "postcss";
import {
  TokenResolver,
  cascade,
  compileDesignCss,
  composite,
  contrast,
  matchRoot,
  parseColorLiteral,
  readDesignFile,
  toHex,
  tokenRules,
  type Rgba,
  type RootState,
  type TokenRule,
} from "../../scripts/lib/cssTokens";
import {
  ALIASES,
  COLOR_TOKENS,
  CONDUIT_COLORS,
  LAYOUT_TOKENS,
  MIDNIGHT_DARK,
  MODES,
  MOTION_TOKENS,
  REMOVED_TOKENS,
  ROW_SURFACES,
  SCHEME_IDS,
  SHARED_COLORS,
  contrastFailures,
} from "../../scripts/lib/tokenContract";
import { COLOR_SCHEMES } from "../../schemes";

const SCHEME_SELECTOR = /^:root\[data-scheme="(ocean|ember|forest|amethyst|rose|midnight)"\]\.(dark|light)$/;
const MODE_BASE = new Set([":root", ":root.dark", ":root.light"]);
const OS_SELECTOR = /^:root\[data-os="(macos|windows|linux)"\]$/;
const RESCOPE_SELECTOR =
  ':where([role="option"][aria-selected="true"], [role="treeitem"][aria-selected="true"], [role="row"][aria-selected="true"], [role="gridcell"][aria-selected="true"], [data-selected])';
/** The one rule that changes a surface inside another: a sheet on a dialog or a menu. */
const ON_OVERLAY_SELECTOR = ".on-overlay";
/** And its match for rows that lie straight on light's canvas: their pointer fill. */
const ON_CANVAS_SELECTOR = ".light .on-canvas";
const COMBOS = SCHEME_IDS.flatMap((scheme) => MODES.map((mode) => ({ scheme, mode })));

let root: Root;
let rules: TokenRule[];

function resolverFor(state: RootState): TokenResolver {
  return new TokenResolver(cascade(rules, state));
}

beforeAll(async () => {
  root = await compileDesignCss();
  rules = tokenRules(root);
}, 60_000);

describe("token cascade", () => {
  it("1. no selector mentions data-platform or data-density", () => {
    const offenders: string[] = [];
    root.walkRules((rule) => {
      if (/data-(platform|density)/.test(rule.selector)) offenders.push(rule.selector);
    });
    expect(offenders).toEqual([]);
  });

  it("2. scheme color tokens live only in :root[data-scheme].dark/.light blocks", () => {
    for (const rule of rules) {
      for (const part of rule.parts) {
        if (!part.includes("data-scheme")) continue;
        expect(SCHEME_SELECTOR.test(part), `${part}`).toBe(true);
      }
    }
  });

  it("a scheme brings its accent ramp and nothing else, except Midnight's black", () => {
    const schemeRules = rules.filter((r) => r.parts.some((p) => SCHEME_SELECTOR.test(p)));
    expect(schemeRules).toHaveLength(12);
    for (const rule of schemeRules) {
      const other = [...rule.decls.keys()].filter((token) => !/^--c-accent-\d+$/.test(token));
      expect(other, rule.selector).toEqual(rule.selector === ':root[data-scheme="midnight"].dark' ? Object.keys(MIDNIGHT_DARK) : []);
    }
  });

  it("every --c-* declaration sits in a layer the model knows, outside any @layer", () => {
    for (const rule of rules) {
      expect(rule.inLayer, rule.selector).toBeNull();
      if (rule.inMedia !== null) {
        expect(rule.inMedia).toBe("(prefers-reduced-motion: reduce)");
        expect([...rule.decls.keys()].every((p) => p.startsWith("--c-motion-"))).toBe(true);
        continue;
      }
      if (rule.selector === RESCOPE_SELECTOR || rule.selector === ON_OVERLAY_SELECTOR || rule.selector === ON_CANVAS_SELECTOR) continue;
      for (const part of rule.parts) {
        const known = MODE_BASE.has(part) || SCHEME_SELECTOR.test(part) || OS_SELECTOR.test(part);
        expect(known, `unexpected token selector ${part}`).toBe(true);
      }
    }
  });

  it("OS rules only set font stacks", () => {
    for (const rule of rules.filter((r) => r.parts.some((p) => OS_SELECTOR.test(p)))) {
      expect([...rule.decls.keys()].every((p) => p.startsWith("--c-font-"))).toBe(true);
    }
  });

  it("3. the layout sizes are plain :root tokens with one value each", () => {
    const setters = rules.filter((r) => Object.keys(LAYOUT_TOKENS).some((t) => r.decls.has(t)));
    expect(new Set(setters.map((r) => r.selector))).toEqual(new Set([":root"]));
    for (const [token, value] of Object.entries(LAYOUT_TOKENS)) {
      expect(setters.flatMap((r) => r.decls.get(token) ?? []), token).toEqual([value]);
    }
  });

  it("motion comes from the design, and all of it drops to 0 with reduced motion so animationend still fires", () => {
    const [reduced, normal] = [true, false].map((media) => {
      const declared = rules.filter((r) => (r.inMedia !== null) === media).flatMap((r) => [...r.decls]).filter(([token]) => token.startsWith("--c-motion-"));
      return Object.fromEntries(declared);
    });
    expect(normal).toEqual(MOTION_TOKENS);
    expect(reduced).toEqual(Object.fromEntries(Object.keys(MOTION_TOKENS).map((token) => [token, "0ms"])));
  });

  it("5. none of the removed tokens is defined anywhere", () => {
    const defined = new Set<string>();
    root.walkDecls((decl) => {
      if (decl.prop.startsWith("--c-")) defined.add(decl.prop);
    });
    expect(REMOVED_TOKENS.filter((token) => defined.has(token))).toEqual([]);
  });

  it("the @theme block drops the removed sizes and the compact variant", () => {
    const theme = readDesignFile("tokens", "theme.css");
    for (const gone of ["--radius-card", "--spacing-titlebar", "--spacing-statusbar", "--spacing-activitybar", "@custom-variant compact", "density.css", "cards.css"]) {
      expect(theme, gone).not.toContain(gone);
    }
    expect(theme).toContain("--color-favorite: var(--c-favorite);");
  });

  it("the selector model covers every token selector", () => {
    for (const rule of rules) {
      if (rule.selector === RESCOPE_SELECTOR || rule.selector === ON_CANVAS_SELECTOR) continue;
      for (const part of rule.parts) expect(matchRoot(part, { mode: "dark", scheme: "ocean" }), part).not.toBeNull();
    }
  });

  it.each(COMBOS)("4. every contract token resolves to a color: $scheme $mode", ({ scheme, mode }) => {
    const resolver = resolverFor({ scheme, mode });
    const missing = COLOR_TOKENS.filter((token) => {
      try {
        resolver.color(token);
        return false;
      } catch {
        return true;
      }
    });
    expect(missing).toEqual([]);
  });

  it("a missing data-scheme resolves exactly like data-scheme=modern", () => {
    for (const mode of MODES) {
      const explicit = resolverFor({ scheme: "modern", mode });
      const implicit = resolverFor({ mode });
      for (const token of COLOR_TOKENS) expect(toHex(implicit.color(token)), token).toBe(toHex(explicit.color(token)));
    }
  });

  it.each(COMBOS)("$scheme $mode has the design's surfaces, text and states", ({ scheme, mode }) => {
    const r = resolverFor({ scheme, mode });
    const own = scheme === "midnight" && mode === "dark" ? MIDNIGHT_DARK : {};
    for (const [token, values] of Object.entries(SHARED_COLORS)) {
      expect(toHex(r.color(token)), token).toBe(own[token] ?? values[MODES.indexOf(mode)]);
    }
  });

  it("fields and plain buttons are a sheet in every scheme but Midnight's dark one", () => {
    for (const { scheme, mode } of COMBOS) {
      const r = resolverFor({ scheme, mode });
      const own = scheme === "midnight" && mode === "dark" ? MIDNIGHT_DARK : {};
      for (const token of ["--c-input-bg", "--c-btn-secondary-bg"]) expect(toHex(r.color(token)), `${scheme} ${mode} ${token}`).toBe(own[token] ?? toHex(r.color("--c-sheet")));
    }
  });

  it("a sheet on a dialog or a menu is what a field is, so Midnight's black never makes a hole there", () => {
    const rule = rules.find(({ selector }) => selector === ON_OVERLAY_SELECTOR);
    expect(Object.fromEntries(rule?.decls ?? [])).toEqual({ "--c-sheet": "var(--c-input-bg)", "--c-sheet-line": "var(--c-btn-secondary-border)" });
    expect(root.toString()).toMatch(/\.on-overlay\s*\{[^}]*--color-sheet:\s*var\(--c-input-bg\)/);
  });

  it.each(COMBOS)("$scheme $mode: a box's solid line is the see-through line on that box's own fill", ({ scheme, mode }) => {
    const r = resolverFor({ scheme, mode });
    const pairs = { "--c-sheet-line": "--c-sheet", "--c-overlay-line": "--c-overlay", "--c-btn-secondary-border": "--c-btn-secondary-bg" };
    for (const [line, fill] of Object.entries(pairs)) {
      const [solid, seen] = [r.color(line), composite(r.color("--c-line"), r.color(fill))];
      for (const part of ["r", "g", "b"] as const) expect(Math.abs(solid[part] - seen[part]) * 255, `${line} ${part}`).toBeLessThan(1);
      expect(solid.a, line).toBe(1);
    }
  });

  it.each(COMBOS)("$scheme $mode: a hovered row never looks like a selected one", ({ scheme, mode }) => {
    const r = resolverFor({ scheme, mode });
    const selected = toHex(r.color("--c-selected"));
    const alike = ROW_SURFACES.filter((s) => toHex(composite(r.color("--c-hover"), r.color(`--c-${s}`))) === selected);
    // A light tray is so close to Selected that its hover lands on it. Rows lie on the tray's sheet, never on the tray.
    expect(alike).toEqual(mode === "light" ? ["tray"] : []);
  });

  it("the default scheme has Conduit's own key and link", () => {
    for (const mode of MODES) {
      const r = resolverFor({ scheme: "modern", mode });
      for (const [token, values] of Object.entries(CONDUIT_COLORS)) expect(toHex(r.color(token)), `${mode} ${token}`).toBe(values[MODES.indexOf(mode)]);
    }
  });

  it.each(COMBOS)("$scheme $mode: a second name is the same color as the design's name", ({ scheme, mode }) => {
    const r = resolverFor({ scheme, mode });
    for (const [second, name] of Object.entries(ALIASES)) expect(toHex(r.color(`--c-${second}`)), second).toBe(toHex(r.color(`--c-${name}`)));
  });

  it("the key is the scheme's 700 step in both modes", () => {
    for (const { scheme, mode } of COMBOS) {
      const r = resolverFor({ scheme, mode });
      expect(toHex(r.color("--c-btn-primary-bg")), `${scheme} ${mode}`).toBe(toHex(r.color("--c-accent-700")));
    }
  });
});

/** Hue in degrees (0 to 360) of an sRGB colour. */
function hue({ r, g, b }: Rgba): number {
  const max = Math.max(r, g, b);
  const d = max - Math.min(r, g, b);
  if (d === 0) return 0;
  const h = max === r ? ((g - b) / d) % 6 : max === g ? (b - r) / d + 2 : (r - g) / d + 4;
  return (h * 60 + 360) % 360;
}

describe("contrast gates", () => {
  it.each(COMBOS)("$scheme $mode passes every gate", (combo) => {
    expect(contrastFailures(rules, combo)).toEqual([]);
  });

  // The 8px connection dot is the product's signature: success must read as green, not olive.
  it.each(COMBOS)("$scheme $mode: success reads as green", ({ scheme, mode }) => {
    expect(hue(resolverFor({ scheme, mode }).color("--c-success"))).toBeGreaterThanOrEqual(100);
    expect(hue(resolverFor({ scheme, mode }).color("--c-success"))).toBeLessThanOrEqual(170);
  });

  it("7. ink-disabled is exempt but still declared", () => {
    for (const { scheme, mode } of COMBOS) expect(resolverFor({ scheme, mode }).has("--c-ink-disabled")).toBe(true);
  });

  it("the three text roles step down in every scheme: ink, then secondary, then muted", () => {
    for (const { scheme, mode } of COMBOS) {
      const r = resolverFor({ scheme, mode });
      const on = (t: string) => contrast(r.color(t), r.color("--c-editor"));
      expect(on("--c-ink"), `${scheme} ${mode}`).toBeGreaterThan(on("--c-ink-secondary"));
      expect(on("--c-ink-secondary"), `${scheme} ${mode}`).toBeGreaterThan(on("--c-ink-muted"));
    }
  });
});

describe("selected-row re-scope", () => {
  it("redeclares quiet text, links and field edges, both the --c-* tokens and the --color-* theme variables", () => {
    let decls: Record<string, string> | null = null;
    root.walkRules((rule) => {
      if (rule.selector !== RESCOPE_SELECTOR) return;
      decls = {};
      rule.walkDecls((d) => {
        decls![d.prop] = d.value;
      });
    });
    expect(decls).toEqual({
      "--c-ink-muted": "var(--c-ink-secondary)",
      "--color-ink-muted": "var(--c-ink-secondary)",
      "--c-accent-text": "var(--c-ink)",
      "--color-link": "var(--c-ink)",
      "--c-accent-text-hover": "var(--c-ink)",
      "--color-link-hover": "var(--c-ink)",
      "--c-checkbox-border": "var(--c-edge-selected)",
      "--color-edge": "var(--c-edge-selected)",
    });
  });

  it("Tailwind reads ink-muted and link through the --color-* variables", () => {
    const css = root.toString();
    expect(css).toMatch(/\.text-ink-muted\s*\{\s*color:\s*var\(--color-ink-muted\)/);
    expect(css).not.toContain("ink-faint");
  });
});

describe("@theme mapping", () => {
  it("sizes, radii and shadows exist only as the v2 tokens: Tailwind's own scales are cleared", () => {
    const theme = readDesignFile("tokens", "theme.css");
    for (const reset of ["--text-*: initial;", "--radius-*: initial;", "--shadow-*: initial;"]) expect(theme).toContain(reset);
    const css = root.toString();
    expect(css).toContain("--radius: var(--c-radius-sm);");
    expect(css).toMatch(/\.rounded\s*\{\s*border-radius:\s*var\(--radius\)/);
    for (const [name, token] of [["normal", "regular"], ["medium", "medium"], ["semibold", "strong"], ["bold", "strong"]]) {
      expect(theme).toContain(`--font-weight-${name}: var(--c-weight-${token});`);
    }
    for (const gone of ["--text-xs:", "--text-sm:", "--text-label:", "--text-badge:", "--radius-sm:", "--radius-xl:", "--radius-control:", "--shadow-sm:", "--shadow-xl:"]) {
      expect(css, gone).not.toContain(gone);
    }
  });
});

describe("scheme metadata follows the resolved tokens", () => {
  it("COLOR_SCHEMES lists the 7 schemes, Modern first", () => {
    expect(COLOR_SCHEMES.map((s) => s.id)).toEqual([...SCHEME_IDS]);
  });

  it.each(COMBOS)("$scheme $mode preview", ({ scheme, mode }) => {
    const r = resolverFor({ scheme, mode });
    const hex = (t: string) => toHex(r.color(t));
    const preview = COLOR_SCHEMES.find((s) => s.id === scheme)!.preview[mode];
    expect({
      shell: toHex(parseColorLiteral(preview.shell)),
      editor: toHex(parseColorLiteral(preview.editor)),
      sidebar: toHex(parseColorLiteral(preview.sidebar)),
      accent: toHex(parseColorLiteral(preview.accent)),
    }).toEqual({ shell: hex("--c-shell"), editor: hex("--c-editor"), sidebar: hex("--c-canvas"), accent: hex("--c-accent") });
  });
});

describe("app.css holds what only the desktop shell needs", () => {
  it("shares no token with core.css, so each has one home", () => {
    const names = (file: string) => new Set([...readDesignFile("tokens", file).matchAll(/^\s*(--c-[\w-]+):/gm)].map((m) => m[1]));
    const core = names("core.css");
    expect(core.size).toBeGreaterThan(100);
    expect([...names("app.css")].filter((token) => core.has(token))).toEqual([]);
  });
});

describe("global rules", () => {
  const base = readDesignFile("tokens", "base.css");

  it("the focus ring is 2px, inside by default and outside where the key color fills the control", () => {
    expect(base).toMatch(/:where\(button,[^{]*\[tabindex\],[^{]*input:not\(\[data-bare\]\), select, textarea\):focus-visible\s*\{\s*outline: 2px solid var\(--c-focus\);\s*outline-offset: -2px;/s);
    expect(base).toMatch(/:where\(\[data-cv-text-button\], input\[type="checkbox"\], input\[type="radio"\], \[data-cv-choice\], \[role="switch"\], \.bg-btn-primary\):focus-visible\s*\{\s*outline-offset: 1px;/s);
    // The one rule that drops the ring gives menu items and options the hover fill instead; nothing else removes it.
    const menuFill = /:where\(\[role\^="menuitem"\], \[role="option"\]\):focus-visible\s*\{\s*outline: none;\s*background-color: var\(--c-menu-hover-bg\);\s*\}/s;
    expect(base).toMatch(menuFill);
    expect(base.replace(menuFill, "")).not.toMatch(/outline:\s*none/);
  });

  it("a part can take the same rings and fill on any page", () => {
    const parts = readDesignFile("tokens", "parts.css");
    expect(parts).toMatch(/@utility focus-ring \{\s*&:focus-visible \{\s*outline: 2px solid var\(--c-focus\);\s*outline-offset: -2px;/);
    expect(parts).toMatch(/@utility focus-ring-outside \{\s*&:focus-visible \{\s*outline: 2px solid var\(--c-focus\);\s*outline-offset: 1px;/);
    expect(parts).toMatch(/@utility focus-fill \{\s*&:focus-visible \{\s*outline: none;\s*background-color: var\(--c-menu-hover-bg\);/);
  });

  it("scrollbars are 8px with token colors, and their thumb keeps 2px free around it, in a menu too", () => {
    expect(base).toMatch(/--scrollbar-width: 8px;/);
    expect(base).toMatch(/::-webkit-scrollbar\s*\{\s*width: var\(--scrollbar-width\);\s*height: var\(--scrollbar-width\);/);
    expect(base).toMatch(/::-webkit-scrollbar-thumb\s*\{\s*border: 2px solid transparent;[^}]*background-clip: padding-box;/);
    expect(base).toMatch(/\[role="menu"\]::-webkit-scrollbar-track\s*\{\s*margin-block: 4px;/);
    // The shorthand resets the clip, and the thumb would fill its whole track again.
    const thumbs = [...base.matchAll(/::-webkit-scrollbar-thumb[^{]*\{([^}]*)\}/g)].map(([, body]) => body);
    expect(thumbs).toHaveLength(4);
    for (const body of thumbs) expect(body).not.toMatch(/background:/);
    expect(base).toContain("var(--c-scrollbar-thumb)");
    expect(base).toContain("var(--c-scrollbar-thumb-hover)");
    expect(base).toContain("var(--c-scrollbar-thumb-active)");
  });

  it("a terminal's scrollbar is a thin bar inside its track, and the whole track still takes the pointer", () => {
    const [, slider] = base.match(/\.xterm \.xterm-scrollable-element > \.scrollbar\.vertical > \.slider\s*\{([^}]*)\}/) ?? [];
    expect(slider).toMatch(/border: solid transparent;\s*border-width: 2px 3px 2px 5px;/);
    // Without !important the terminal's own background shorthand resets the clip.
    expect(slider).toMatch(/background-clip: padding-box !important;/);
    // Clipping the box itself would leave only the drawn bar to grab.
    expect(slider).not.toMatch(/clip-path/);
  });

  it("native controls follow the mode", () => {
    expect(base).toMatch(/:root\.dark\s*\{\s*color-scheme: dark;/);
    expect(base).toMatch(/:root\.light\s*\{\s*color-scheme: light;/);
  });
});
