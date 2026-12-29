import path from "node:path";
import { appAround, isTest, listFiles, readJson, readText } from "./files.mjs";
import { themeNames } from "./classes.mjs";
import { checkImports, checkParts } from "./folder.mjs";
import { applyExceptions } from "./exceptions.mjs";
import { createNames } from "./names.mjs";
import { checkTree, parseScreen } from "./screens.mjs";
import { checkStylesheet } from "./styles.mjs";
import { contrastProblems, tokensAreCurrent } from "./tokens.mjs";

/** Where a screen's import leads, for the files of the app itself. */
function importedFile(from, file, files) {
  const target = from.startsWith("@/") ? `src/${from.slice(2)}` : from.startsWith(".") ? path.posix.join(path.posix.dirname(file), from) : null;
  return target && ["", ".ts", ".tsx", "/index.ts", "/index.tsx"].map((ending) => target + ending).find((name) => files.has(name));
}

/** Everything the app's screens draw by hand, exceptions included. */
export function checkApp(app, themed) {
  const files = listFiles(path.join(app, "src"), (file) => /\.(?:[cm]?[jt]sx?|css)$/.test(file) && !isTest(file)).map((file) => `src/${file}`);
  const read = (file) => readText(path.join(app, file));
  const trees = new Map(files.filter((file) => !file.endsWith(".css")).map((file) => [file, parseScreen(read(file), file)]));
  const names = createNames((from, file) => trees.get(importedFile(from, file, trees)) ?? null);
  return files.flatMap((file) => (trees.has(file) ? checkTree(trees.get(file), themed, names) : checkStylesheet(read(file), file)));
}

export const exceptionsFile = (design) => path.join(design, "scripts", "exceptions.json");

/** What the screens of the app around the folder draw by hand, or nothing where the folder stands on its own. */
export function readScreens(design) {
  const app = appAround(design);
  return app ? checkApp(app, themeNames(design)) : [];
}

const line = ({ file, line: at, rule, found, use }) => `${file}:${at}  ${rule}  ${found}\n    Use ${use}.`;

/** One text for each thing that is wrong; none when the design system holds. */
export async function check(design) {
  const { findings, problems } = appAround(design) ? applyExceptions(readScreens(design), readJson(exceptionsFile(design))) : { findings: [], problems: [] };
  return [
    ...checkImports(design).map(line),
    ...checkParts(design).map(line),
    ...problems,
    ...findings.map(line),
    ...(await contrastProblems(design)),
    ...((await tokensAreCurrent(design)) ? [] : ["tokens/tokens.json does not match the CSS. Write it again: npm run design:tokens"]),
  ];
}

export const listFinding = line;
