// @vitest-environment node
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import type { Root, Rule } from "postcss";
import { compileCss, readDesignFile } from "../../scripts/lib/cssTokens";

const DESIGN_ROOT = fileURLToPath(new URL("../../", import.meta.url));
const PAGE = path.join(DESIGN_ROOT, "page.css");
const elsewhere = fs.mkdtempSync(path.join(os.tmpdir(), "design-installed-"));
afterAll(() => fs.rmSync(elsewhere, { recursive: true, force: true }));

/** Selectors that reach a page's own elements. A part's rules start from a class, a role or a data attribute. */
const REACHES_THE_PAGE = /(^|[\s,>+~(])(\*|html|body|a|button|input|select|textarea|summary)(?![\w-])|(^|,)\s*::|:focus-visible\)?$/;

/** A class such as .has-[>button:active] names an element without selecting one. */
const withoutEscapes = (selector: string) => selector.replace(/\\./g, "");

let page: Root;
let bare: Root;

beforeAll(async () => {
  page = await compileCss('@import "tailwindcss";\n@import "./styles.css";', PAGE, elsewhere);
  bare = await compileCss('@import "tailwindcss";', PAGE, elsewhere);
}, 60_000);

/** Top-level rules that set something a person can see: not a nested state of a class, nor Tailwind's own --tw- defaults. */
function selectors(root: Root): string[] {
  const found: string[] = [];
  root.walkRules((rule: Rule) => {
    const inKeyframes = /keyframes$/.test((rule.parent as { name?: string }).name ?? "");
    const internal = rule.nodes.every((node) => node.type === "decl" && node.prop.startsWith("--tw-"));
    if (!inKeyframes && !internal && !rule.selector.startsWith("&")) found.push(rule.selector);
  });
  return found;
}

describe("styles.css in a page that does not hold this folder", () => {
  it("brings the parts' own classes, which Tailwind does not look for in installed packages", () => {
    const css = page.toString();
    expect(css).toMatch(/\.bg-btn-primary\s*\{/);
    expect(css).toMatch(/\.shadow-modal\s*\{/);
  });

  it("adds no rule for the page's own elements: no text selection, scrollbar, focus or body rule", () => {
    const tailwinds = new Set(selectors(bare));
    expect(selectors(page).filter((selector) => !tailwinds.has(selector) && REACHES_THE_PAGE.test(withoutEscapes(selector)))).toEqual([]);
    expect(page.toString()).not.toContain("::-webkit-scrollbar");
  });

  it("declares every token its classes read, so no part needs app.css", () => {
    const declared = new Set<string>();
    const read = new Set<string>();
    page.walkDecls((decl) => {
      if (decl.prop.startsWith("--c-")) declared.add(decl.prop);
      for (const [, token] of decl.value.matchAll(/var\((--c-[\w-]+)\)/g)) read.add(token);
    });
    expect(read.size).toBeGreaterThan(50);
    expect([...read].filter((token) => !declared.has(token))).toEqual([]);
  });

  it("leaves the desktop shell's tokens and names to app.css", () => {
    const css = page.toString();
    for (const name of ["--c-tabstrip-h", "--c-shell", "--c-team-bg", "--color-team", "--spacing-tabstrip"]) expect(css, name).not.toContain(name);
  });
});

describe("the fonts", () => {
  const faces = readDesignFile("fonts", "fonts.css");

  it("come with the folder, each with its license", () => {
    const files = [...faces.matchAll(/url\("\.\/([^"]+)"\)/g)].map((m) => m[1]);
    expect(files).toHaveLength(8);
    for (const file of [...files, "Inter-LICENSE.txt", "JetBrainsMono-LICENSE.txt"]) expect(fs.existsSync(path.join(DESIGN_ROOT, "fonts", file)), file).toBe(true);
    for (const license of ["Inter-LICENSE.txt", "JetBrainsMono-LICENSE.txt"]) expect(readDesignFile("fonts", license)).toContain("SIL OPEN FONT LICENSE Version 1.1");
  });

  it("never swap under text that is already drawn, and show what was typed in the fonts' own letters: no joined signs, no alternate shapes", () => {
    const blocks = faces.match(/@font-face \{[^}]*\}/g) ?? [];
    expect(blocks).toHaveLength(8);
    for (const block of blocks) {
      expect(block).toContain("font-display: block;");
      expect(block).toContain('font-feature-settings: "calt" 0;');
    }
  });

  it("stand first in every system's list, with that system's own fonts behind them", () => {
    const stacks = [...readDesignFile("tokens", "core.css").matchAll(/--c-font-(ui|mono): ([^;]+);/g)];
    expect(stacks).toHaveLength(8);
    for (const [, kind, stack] of stacks) {
      expect(stack.startsWith(kind === "ui" ? '"Inter", ' : '"JetBrains Mono", '), stack).toBe(true);
      expect(stack.split(",").length).toBeGreaterThan(2);
    }
  });
});
