/** What a built stylesheet has, and what it should have: rules for classes, values for tokens, fonts. */
import path from "node:path";
import tailwind from "@tailwindcss/postcss";
import postcss from "postcss";
import ts from "typescript";
import { listFiles, readText } from "./files.mjs";

const CLASS = /\.((?:\\[\da-f]{1,6}\s?|\\.|[\w-]|[^\x00-\x7f])+)/gi;
const unescape = (name) => name.replace(/\\([\da-f]{1,6})\s?|\\(.)/gi, (_, code, sign) => (code ? String.fromCodePoint(parseInt(code, 16)) : sign));

export function classesIn(css) {
  const found = new Set();
  postcss.parse(css).walkRules((rule) => {
    for (const [, name] of rule.selector.matchAll(CLASS)) found.add(unescape(name));
  });
  return found;
}

/** Tokens some rule reads and nothing declares. A class like bg-(--c-gone) has a rule, and that rule sets nothing. */
export function tokensWithoutValue(css) {
  const declared = new Set();
  const read = new Set();
  postcss.parse(css).walkDecls(({ prop, value }) => {
    if (prop.startsWith("--")) declared.add(prop);
    for (const [, token] of value.matchAll(/var\((--c-[\w-]+)\)/g)) read.add(token);
  });
  return [...read].filter((token) => !declared.has(token));
}

/** Fonts of the folder the built stylesheet does not load. The build puts eight signs of its own behind the name. */
export function fontsLeftOut(css, fonts) {
  const loaded = [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map((match) => path.posix.basename(match[1]).replace(/-[\w-]{8}\.woff2$/, ".woff2"));
  return fonts.filter((file) => !loaded.includes(file));
}

const isPart = (file) => /\.tsx?$/.test(file) && !/\.(?:test|show)\.tsx?$/.test(file);

/** Every word in every string of the parts. Some are classes. */
function wordsInParts(design) {
  const words = new Set();
  const visit = (node) => {
    if (ts.isStringLiteralLike(node) || ts.isTemplateHead(node) || ts.isTemplateMiddleOrTemplateTail(node)) for (const word of node.text.split(/\s+/)) words.add(word);
    ts.forEachChild(node, visit);
  };
  const folder = path.join(design, "components");
  for (const file of listFiles(folder, isPart)) visit(ts.createSourceFile(file, readText(path.join(folder, file)), ts.ScriptTarget.Latest, true));
  return [...words].filter((word) => /^[^"\\{};]+$/.test(word));
}

/** The words Tailwind makes a rule for when it is handed them one by one, so a file it failed to look in cannot hide them. */
export async function classesPartsNeed(design) {
  const words = wordsInParts(design);
  const css = `@import "tailwindcss" source(none);\n@import "./styles.css";\n@source inline("${words.join(" ")}");`;
  const { css: built } = await postcss([tailwind({ base: design, optimize: false })]).process(css, { from: path.join(design, "standalone-check.css") });
  const made = classesIn(built);
  return words.filter((word) => made.has(word));
}
