// @vitest-environment node
import { describe, expect, it } from "vitest";
import fs from "node:fs";
import path from "node:path";
import ts from "typescript";

const ICONS = path.resolve(__dirname, "..");
const ICON_LIBRARIES = /^(lucide-react|@phosphor-icons|@hugeicons|@iconify-json|@fluentui|@tabler)\b/;

/** What a file always pulls in with it: its static imports and re-exports, not `import()` or types. */
function staticImports(file: string): string[] {
  const source = ts.createSourceFile(file, fs.readFileSync(file, "utf8"), ts.ScriptTarget.Latest, true);
  return source.statements.flatMap((node) => {
    if (ts.isImportDeclaration(node) && node.importClause?.isTypeOnly) return [];
    if (ts.isExportDeclaration(node) && node.isTypeOnly) return [];
    if (!ts.isImportDeclaration(node) && !ts.isExportDeclaration(node)) return [];
    return node.moduleSpecifier && ts.isStringLiteral(node.moduleSpecifier) ? [node.moduleSpecifier.text] : [];
  });
}

function resolveRelative(from: string, specifier: string): string {
  const base = path.resolve(path.dirname(from), specifier);
  const found = [`${base}.ts`, `${base}.tsx`, path.join(base, "index.ts")].find((file) => fs.existsSync(file));
  if (!found) throw new Error(`${from} imports ${specifier}, which is not there`);
  return found;
}

function staticGraph(entry: string): { files: string[]; packages: string[] } {
  const files = new Set<string>();
  const packages = new Set<string>();
  const visit = (file: string) => {
    if (files.has(file)) return;
    files.add(file);
    for (const specifier of staticImports(file)) {
      if (specifier.startsWith(".")) visit(resolveRelative(file, specifier));
      else packages.add(specifier);
    }
  };
  visit(entry);
  return { files: [...files].map((file) => path.relative(ICONS, file).split(path.sep).join("/")), packages: [...packages] };
}

describe("what the icons put in the first chunk", () => {
  const graph = staticGraph(path.join(ICONS, "index.ts"));

  it("holds Phosphor's path data and no other pack", () => {
    expect(graph.files.filter((file) => file.startsWith("generated/"))).toEqual(["generated/phosphor.ts"]);
    expect(graph.files.filter((file) => /^packs\/(lucide|phosphor|hugeicons|material|fluent|tabler)\b/.test(file))).toEqual(["packs/phosphor.ts"]);
  });

  it("holds no icon library, whose files carry far more than the drawings used", () => {
    expect(graph.packages.filter((name) => ICON_LIBRARIES.test(name))).toEqual([]);
  });
});
