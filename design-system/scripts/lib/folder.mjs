/** What the design system asks of its own folder: nothing from the app, no package it does not declare, and a page and notes for every part. */
import fs from "node:fs";
import { isBuiltin } from "node:module";
import path from "node:path";
import postcss from "postcss";
import ts from "typescript";
import { isTest, listFiles, partNames, readJson, readText } from "./files.mjs";
import { leftFromStart } from "./starter.mjs";

const APP_NAMES = /^(?:@\/|\/?src\/|electron(?:\/|$))/;
const USE_INSTEAD = "a prop, or a new function in host.ts that the app fills in";
const USE_DECLARED = "a package that design-system/package.json declares, or declare it there";

/** What never reaches an app that installs the folder, so devDependencies will do. */
const DEV_ONLY = /^(?:catalogue|scripts)\/|\.show\.tsx$|^[^/]+\.config\.[cm]?[jt]s$/;

const lineAt = (text, position) => text.slice(0, position).split("\n").length;

/** Vite's own ways to reach a file, which TypeScript does not count as an import. */
const REACHES = /(?:\bimport\.meta\.glob\(\s*\[?|\bnew URL\()\s*["'`]([^"'`]+)["'`]/g;

function importsOf(from, text) {
  if (!from.endsWith(".css")) {
    const reached = [...text.matchAll(REACHES)].map((match) => ({ name: match[1], line: lineAt(text, match.index) }));
    return [...ts.preProcessFile(text, true, true).importedFiles.map(({ fileName, pos }) => ({ name: fileName, line: lineAt(text, pos) })), ...reached.map((found) => ({ ...found, isFile: true }))];
  }
  const found = [];
  const css = postcss.parse(text, { from });
  css.walkAtRules(/^(?:import|source|plugin|config|reference)$/, (rule) => {
    const name = /["']([^"']+)["']|url\(([^)]+)\)/.exec(rule.params)?.slice(1).find(Boolean);
    if (name) found.push({ name, line: rule.source.start.line, isFile: fs.existsSync(path.resolve(path.dirname(from), name)) });
  });
  css.walkDecls((declaration) => {
    for (const [, name] of declaration.value.matchAll(/url\(\s*["']?([^"')]+)/g)) found.push({ name, line: declaration.source.start.line, isFile: true });
  });
  return found;
}

/** "react-dom/client" is the package react-dom, and "@scope/name/more" is @scope/name. */
const packageOf = (name) => name.split("/").slice(0, name.startsWith("@") ? 2 : 1).join("/");
const isPackage = (name) => !/^[./#]|^[a-z]+:/.test(name) && !isBuiltin(name);

/** Which rule an import breaks, or null. */
function judgeImport(design, file, { name, isFile }, declared) {
  if (APP_NAMES.test(name) || (name.startsWith(".") && path.relative(design, path.resolve(design, path.dirname(file), name)).startsWith(".."))) return { rule: "app-import", use: USE_INSTEAD };
  if (isFile || !isPackage(name)) return null;
  const allowed = isTest(file) || DEV_ONLY.test(file) ? declared.dev : declared.shipped;
  return allowed.has(packageOf(name)) ? null : { rule: "undeclared-package", use: USE_DECLARED };
}

export function checkImports(design) {
  const { name: own, dependencies, peerDependencies, devDependencies } = readJson(path.join(design, "package.json"));
  const shipped = new Set([own, ...Object.keys({ ...dependencies, ...peerDependencies })]);
  const declared = { shipped, dev: new Set([...shipped, ...Object.keys(devDependencies ?? {})]) };
  return listFiles(design, (file) => /\.(?:[cm]?[jt]sx?|css)$/.test(file)).flatMap((file) =>
    importsOf(path.join(design, file), readText(path.join(design, file))).flatMap((found) => {
      const broken = judgeImport(design, file, found, declared);
      return broken ? [{ file: `design-system/${file}`, line: found.line, ...broken, found: `import from "${found.name}"` }] : [];
    }),
  );
}

const PAGE = { rule: "no-show-page", ending: ".show.tsx", found: "a part nobody can see in the catalogue", use: "a page with every state; Button.show.tsx shows how" };
const NOTES = { rule: "no-notes", ending: ".md", found: "a part without notes", use: "half a page: when to use it, when not to, one example; Button.md shows how" };

const LOOSE = { rule: "loose-part", line: 1, found: "a part without a folder of its own", use: "npm run design:new, which makes the folder with a page and notes" };

const LEFT_OVER = { rule: "starter-text", found: "what design:new wrote, about a part that has changed since", use: "words and examples of your own" };

export function checkParts(design) {
  const loose = fs.readdirSync(path.join(design, "components")).filter((file) => /\.[jt]sx?$/.test(file)).map((file) => ({ file: `design-system/components/${file}`, ...LOOSE }));
  const incomplete = partNames(design).flatMap((name) =>
    [PAGE, NOTES].flatMap(({ ending, ...finding }) => {
      const file = `components/${name}/${name}${ending}`;
      const written = fs.existsSync(path.join(design, file)) && readText(path.join(design, file)).trim() !== "";
      return written ? [] : [{ file: `design-system/${file}`, line: 1, ...finding }];
    }),
  );
  const leftOver = partNames(design).flatMap((name) => {
    const written = (file) => (fs.existsSync(path.join(design, "components", name, file)) ? readText(path.join(design, "components", name, file)) : "");
    return leftFromStart(name, written).map((file) => ({ file: `design-system/components/${name}/${file}`, line: 1, ...LEFT_OVER }));
  });
  return [...loose, ...incomplete, ...leftOver];
}
