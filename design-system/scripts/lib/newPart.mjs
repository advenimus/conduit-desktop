import fs from "node:fs";
import path from "node:path";
import { listFiles, readText } from "./files.mjs";
import { starterFiles } from "./starter.mjs";

export const DEFAULT_GROUP = "Content";
const PATTERNS = "Patterns";

/** The catalogue's groups, read from the list the catalogue itself uses. */
export function showGroups(design) {
  const list = /SHOW_GROUPS = \[([^\]]+)\]/.exec(readText(path.join(design, "catalogue", "show.tsx")))?.[1] ?? "";
  return [...list.matchAll(/"([^"]+)"/g)].map((match) => match[1]);
}

/** Every name a new part could be mixed up with, by who has it: folders, catalogue pages and what index.ts exports. */
function takenNames(design) {
  const folders = fs.readdirSync(path.join(design, "components")).map((name) => [name, `components/${name} exists already`]);
  const pages = listFiles(path.join(design, "catalogue", "pages"), (file) => file.endsWith(".show.tsx")).map((file) => [file.replace(".show.tsx", ""), "the catalogue has a page with that name"]);
  const exported = [...readText(path.join(design, "index.ts")).matchAll(/export \{([^}]+)\}/g)]
    .flatMap((match) => match[1].split(","))
    .map((name) => [name.replace(/^\s*type\s+/, "").trim(), "index.ts exports that name already"]);
  return new Map([...exported, ...pages, ...folders].map(([name, why]) => [name.toLowerCase(), why]));
}

/** Whether a new part's own files use this name for something else already, such as Row. */
function clashes(name, group) {
  const code = Object.entries(starterFiles("NewPart", group)).filter(([file]) => file.endsWith(".tsx")).map(([, text]) => text.replace(/"[^"\n]*"|\/\*[\s\S]*?\*\//g, ""));
  return code.some((text) => new RegExp(`\\b${name}\\b`).test(text));
}

/** Why this part cannot be made, or null. */
export function refusal(design, name, group) {
  if (!name) return "Name the part: npm run design:new SessionPicker";
  if (!/^[A-Z][A-Za-z\d]*$/.test(name) || !/[a-z]/.test(name)) return `"${name}" is not in PascalCase. Write it like SessionPicker.`;
  const taken = takenNames(design);
  const why = taken.get(name.toLowerCase()) ?? taken.get(`${name}props`.toLowerCase());
  if (why) return `"${name}" is taken: ${why}.`;
  const groups = showGroups(design);
  if (!groups.includes(group)) return `The catalogue has no group "${group}". It has ${groups.join(", ")}.`;
  return clashes(name, group) ? `"${name}" is taken: the page of every new part uses that name.` : null;
}

/** Parts stand above the patterns in index.ts, each kind after the last of its own. */
function withExport(index, name, group) {
  const lines = index.split("\n");
  const patterns = lines.findIndex((line) => line.startsWith("// Patterns"));
  const end = group === PATTERNS || patterns < 0 ? lines.length : patterns;
  const last = lines.slice(0, end).findLastIndex((line) => line.includes('from "./components/'));
  return lines.toSpliced(last + 1, 0, `export { ${name}, type ${name}Props } from "./components/${name}/${name}";`).join("\n");
}

/** Makes the folder and exports the part. Returns the files, as paths from the design system's folder. */
export function makePart(design, name, group = DEFAULT_GROUP) {
  const no = refusal(design, name, group);
  if (no) throw new Error(no);
  const folder = path.join(design, "components", name);
  const index = path.join(design, "index.ts");
  const files = starterFiles(name, group);
  fs.mkdirSync(folder);
  for (const [file, text] of Object.entries(files)) fs.writeFileSync(path.join(folder, file), text);
  fs.writeFileSync(index, withExport(readText(index), name, group));
  return [...Object.keys(files).map((file) => `components/${name}/${file}`), "index.ts"];
}
