// @vitest-environment node
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { SETTINGS_NAV } from "../settingsPages";

const ROOT = join(__dirname, "../../../..");
const SOURCES = ["src", "design-system", "electron", "mcp/src"];
// The phone app's own Settings, named in text that tells the user what to do on the phone.
const PHONE_SIDE = ["Paired hosts"];
const DIRECTION = /\bSettings(?:,| >| &gt;) (?:under )?([A-Z][A-Za-z]*(?: [a-z]+)*)/g;

function navLabels(): string[] {
  return SETTINGS_NAV.flatMap((entry) => (entry.kind === "group" ? [entry.label, ...entry.children.map((c) => c.label)] : [entry.label]));
}

function sourceFiles(dir: string): string[] {
  return readdirSync(dir).flatMap((name) => {
    const path = join(dir, name);
    if (name === "node_modules" || name === "__tests__" || name === "__vectors__") return [];
    if (statSync(path).isDirectory()) return sourceFiles(path);
    return /\.(ts|tsx)$/.test(name) && !/\.test\.tsx?$/.test(name) ? [path] : [];
  });
}

/** Every "Settings, <page>" or "Settings > <page>" the app shows or sends, with where it is (comments left out). */
function directions(): { where: string; page: string }[] {
  return SOURCES.flatMap((dir) => sourceFiles(join(ROOT, dir))).flatMap((file) => {
    const text = readFileSync(file, "utf8")
      .split("\n")
      .filter((line) => !/^\s*(\/\/|\/?\*|import\b)/.test(line))
      .join("\n");
    return [...text.matchAll(DIRECTION)].map((m) => ({ where: `${relative(ROOT, file)}: ${m[0]}`, page: m[1] }));
  });
}

const namesAPage = (page: string, labels: string[]) => labels.some((label) => page === label || page.startsWith(`${label} `));

describe("directions to a Settings page", () => {
  it("name a page the Settings nav has", () => {
    const labels = navLabels();
    const found = directions();
    expect(found.length).toBeGreaterThan(5);
    const wrong = found.filter((d) => !PHONE_SIDE.includes(d.page) && !namesAPage(d.page, labels)).map((d) => d.where);
    expect(wrong).toEqual([]);
  });
});
