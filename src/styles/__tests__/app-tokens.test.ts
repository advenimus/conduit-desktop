// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import type { Root } from "postcss";
import { TokenResolver, cascade, parseColorLiteral, toHex, tokenRules, type TokenRule } from "../../../design-system/scripts/lib/cssTokens";
import { MODES, REMOVED_TOKENS, SCHEME_IDS } from "../../../design-system/scripts/lib/tokenContract";
import { compileIndexCss, readRepoFile } from "./appCss";

const COMBOS = SCHEME_IDS.flatMap((scheme) => MODES.map((mode) => ({ scheme, mode })));
const APP_STYLES = [["src", "index.css"], ...["tabs.css", "sash.css", "titlebar.css", "prose.css", "answeredFold.css"].map((file) => ["src", "styles", "components", file])];

let root: Root;
let rules: TokenRule[];

beforeAll(async () => {
  root = await compileIndexCss();
  rules = tokenRules(root);
}, 60_000);

describe("the app's stylesheet on top of the design system", () => {
  it("defines no --c-* token of its own: they all come from design-system/tokens", () => {
    for (const file of APP_STYLES) expect(readRepoFile(...file), file.join("/")).not.toMatch(/--c-[\w-]+\s*:/);
  });

  it("no selector mentions data-platform or data-density, and no removed token is defined", () => {
    const offenders: string[] = [];
    root.walkRules((rule) => void (/data-(platform|density)/.test(rule.selector) && offenders.push(rule.selector)));
    expect(offenders).toEqual([]);
    const defined = new Set(rules.flatMap((rule) => [...rule.decls.keys()]));
    expect(REMOVED_TOKENS.filter((token) => defined.has(token))).toEqual([]);
  });

  it("entry-type colors compile to tokens (entryIcons.ts uses them)", () => {
    const css = root.toString();
    const icons = readRepoFile("src", "components", "entries", "entryIcons.ts");
    const used = [...new Set([...icons.matchAll(/text-entry-([a-z]+)/g)].map((m) => m[1]))];
    expect(used.length).toBeGreaterThan(6);
    for (const entry of used) {
      expect(css).toMatch(new RegExp(`\\.text-entry-${entry}\\s*\\{\\s*color:\\s*var\\(--color-entry-${entry}\\)`));
      expect(css).toContain(`--color-entry-${entry}: var(--c-entry-${entry});`);
    }
  });

  it("uses the names of the token sizes only: Tailwind's own scales are cleared", () => {
    const css = root.toString();
    for (const gone of ["ink-faint", "--text-xs:", "--text-sm:", "--text-label:", "--text-badge:", "--radius-sm:", "--radius-xl:", "--radius-control:", "--shadow-sm:", "--shadow-xl:"]) {
      expect(css, gone).not.toContain(gone);
    }
  });
});

describe("the build", () => {
  // Tailwind's own minifying drops which file a rule came from, and Vite needs that to find the font files. Vite minifies anyway.
  it("leaves minifying to Vite, so the fonts' addresses are found", () => {
    expect(readRepoFile("postcss.config.js")).toMatch(/"?'?@tailwindcss\/postcss'?"?:\s*\{\s*optimize:\s*false/);
  });

  // The shipped windows open from files, where a stylesheet asks for its fonts without crossorigin: only the same kind of request is reused.
  it.each(["index.html", "overlay.html", "picker.html"])("%s asks for the app's font early, in the way its stylesheet will", (page) => {
    const early = /<link rel="preload"[^>]*InterVariable\.woff2"[^>]*>/.exec(readRepoFile(page))?.[0];
    expect(early).toContain('as="font"');
    expect(early).not.toContain("crossorigin");
  });
});

describe("only classes the app uses are in its stylesheet", () => {
  it("reads none from tests, documents, scripts or the catalogue's pages", () => {
    const css = root.toString();
    // Named only in a test, in docs/ or in another package; each was in the file before the sources were listed.
    for (const stray of ["w-[Npx]", "[appwrite:setup]", "[rdp:input]", "[ai:ipc]", "bg-(--c-dropdown-bg)", "bg-amber-500"]) {
      expect(css, stray).not.toContain(stray.replace(/[^\w-]/g, "\\$&"));
    }
  });

  it("still has the shared parts' classes", () => {
    for (const used of ["bg-btn-primary", "shadow-modal", "h-row", "size-toolbar"]) expect(root.toString()).toMatch(new RegExp(`\\.${used}\\s*\\{`));
  });
});

describe("shell colors follow the resolved tokens", () => {
  const shellColors = JSON.parse(readRepoFile("src", "lib", "appearance", "shell-colors.json")) as Record<string, Record<string, { shell: string; fg: string }>>;

  it.each(COMBOS)("$scheme $mode in shell-colors.json", ({ scheme, mode }) => {
    const r = new TokenResolver(cascade(rules, { scheme, mode }));
    const boot = shellColors[scheme][mode];
    expect({ shell: toHex(parseColorLiteral(boot.shell)), fg: toHex(parseColorLiteral(boot.fg)) }).toEqual({
      shell: toHex(r.color("--c-shell")),
      fg: toHex(r.color("--c-ink-muted")),
    });
  });

  it("shell-colors.json has exactly the 7 schemes", () => {
    expect(Object.keys(shellColors).sort()).toEqual([...SCHEME_IDS].sort());
  });
});
