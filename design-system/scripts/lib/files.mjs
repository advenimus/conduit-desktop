import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const DESIGN = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..");

const SKIPPED_FOLDERS = new Set(["node_modules", "dist"]);

/** The app around the folder, or null where the folder stands on its own. */
export function appAround(design) {
  const app = path.dirname(design);
  return fs.existsSync(path.join(app, "src")) && fs.existsSync(path.join(app, "package.json")) ? app : null;
}

/** Tests, their setup and type declarations: nothing of it reaches the app. */
export const isTest = (file) => /(?:^|\/)(?:__tests__|test)\/|\.test\.\w+$|\.d\.[cm]?ts$/.test(file);

/** Every file under `dir` that `wanted` accepts, sorted, as paths from `dir` with forward slashes. */
export function listFiles(dir, wanted, under = "") {
  return fs
    .readdirSync(path.join(dir, under), { withFileTypes: true })
    .sort((a, b) => (a.name < b.name ? -1 : 1))
    .flatMap((entry) => {
      const file = under ? `${under}/${entry.name}` : entry.name;
      if (entry.isDirectory()) return SKIPPED_FOLDERS.has(entry.name) ? [] : listFiles(dir, wanted, file);
      return wanted(file) ? [file] : [];
    });
}

/** The text of a file with the same line ends on every system. */
export const readText = (file) => fs.readFileSync(file, "utf8").replaceAll("\r\n", "\n");

export const readJson = (file) => JSON.parse(readText(file));

export const writeJson = (file, value) => fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`);

/** The names of the parts: the folders in components/ that hold one. */
export function partNames(design) {
  return fs
    .readdirSync(path.join(design, "components"), { withFileTypes: true })
    .filter((entry) => entry.isDirectory() && !["shared", "__tests__"].includes(entry.name))
    .map((entry) => entry.name)
    .sort();
}
