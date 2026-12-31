// @vitest-environment node
// The first "@layer" a page reads sets the order of its cascade layers for good. A sheet that opens "components"
// before the order is set puts it under the reset, which then beats every rule in it.
import fs from "node:fs";
import path from "node:path";
import type { Root } from "postcss";
import { beforeAll, describe, expect, it } from "vitest";
import { compileIndexCss, readRepoFile } from "./appCss";

const PAGES = ["index.html", "picker.html", "overlay.html"];
/** The only modules that load a stylesheet of ours, and which one. */
const ENTRIES: Readonly<Record<string, string>> = {
  "src/main.tsx": "src/index.css",
  "src/picker.tsx": "src/index.css",
  "src/overlay.tsx": "src/index.css",
  "design-system/catalogue/main.tsx": "design-system/catalogue/catalogue.css",
  "design-system/catalogue/standalone/main.jsx": "design-system/catalogue/standalone/page.css",
};
const PACKAGE_STYLES: Readonly<Record<string, string>> = { "@conduit/design-system/styles.css": "design-system/styles.css" };
const SKIPPED = new Set(["node_modules", "dist", "__tests__", "test"]);

const root = path.resolve(__dirname, "..", "..", "..");
const withoutComments = (css: string) => css.replace(/\/\*[\s\S]*?\*\//g, "");
const opensALayer = (css: string) => /@layer\b[^;{]*\{|@import[^;]*\blayer\b/.test(withoutComments(css));

function filesUnder(folder: string): string[] {
  return fs.readdirSync(path.join(root, folder), { withFileTypes: true }).flatMap((item) => {
    const file = `${folder}/${item.name}`;
    if (item.isDirectory()) return SKIPPED.has(item.name) ? [] : filesUnder(file);
    return [file];
  });
}

const files = [...filesUnder("src"), ...filesUnder("design-system")];

/** The stylesheet and every one of ours that it brings in with "@import". */
function broughtBy(sheet: string): string[] {
  const imported = [...withoutComments(readRepoFile(sheet)).matchAll(/@import\s+["']([^"']+)["']/g)].map((m) => m[1]);
  const ours = imported.flatMap((from) => (from.startsWith(".") ? [path.posix.join(path.posix.dirname(sheet), from)] : (PACKAGE_STYLES[from] ?? [])));
  return [sheet, ...ours.flatMap(broughtBy)];
}

/** The names of the layers, in the order a browser would meet them. */
function layerOrder(css: Root): string[] {
  const names: string[] = [];
  css.walkAtRules("layer", (rule) => {
    names.push(...rule.params.split(",").map((name) => name.trim()));
  });
  return [...new Set(names)];
}

const statementIn = (html: string) => /<style>\s*@layer ([^;{]+);\s*<\/style>/.exec(html);

describe("the order of the cascade layers", () => {
  let order: string[];
  beforeAll(async () => {
    order = layerOrder(await compileIndexCss());
  }, 60_000);

  it.each(PAGES)("%s sets it before anything else the page loads, the way the app's stylesheet has it", (page) => {
    const html = readRepoFile(page);
    const statement = statementIn(html);
    expect(statement, `${page} has no <style>@layer ...;</style>`).not.toBeNull();
    expect(statement![1].split(",").map((name) => name.trim())).toEqual(order);
    const before = html.slice(0, statement!.index).replace(/<!--(?! conduit:)[\s\S]*?-->/g, "");
    expect(before).not.toMatch(/<style|<link|<script|<!-- conduit:/);
  });

  it("no module but a page's own brings a stylesheet of ours", () => {
    const found = files
      .filter((file) => /\.(tsx?|jsx?|mjs)$/.test(file) && !/\.test\./.test(file))
      .flatMap((file) =>
        [...readRepoFile(file).matchAll(/^\s*import\s+(?:[^"';]*?\sfrom\s+)?["']([^"']+\.css)["']|\bimport\(\s*["']([^"']+\.css)["']/gm)].map((m) => {
          const from = m[1] ?? m[2];
          return { file, from, sheet: from.startsWith(".") ? path.posix.join(path.posix.dirname(file), from) : null };
        }),
      );
    expect(found.filter((i) => i.sheet !== null && ENTRIES[i.file] !== i.sheet).map((i) => `${i.file} imports ${i.from}`)).toEqual([]);
    // Another package's sheet may come in anywhere, as long as it has no layer of its own.
    const theirs = found.filter((i) => i.sheet === null).map((i) => i.from);
    expect(theirs.length).toBeGreaterThan(0);
    expect(theirs.filter((from) => opensALayer(readRepoFile("node_modules", from)))).toEqual([]);
  });

  it("every stylesheet with a layer is part of a page's own stylesheet", () => {
    const loaded = new Set(Object.values(ENTRIES).flatMap(broughtBy));
    const layered = files.filter((file) => file.endsWith(".css") && opensALayer(readRepoFile(file)));
    expect(layered.length).toBeGreaterThan(0);
    expect(layered.filter((file) => !loaded.has(file))).toEqual([]);
  });
});
