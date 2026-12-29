// Checks that the design system holds: npm run design:check
//
//   npm run design:check                                   fails on anything hand-made that exceptions.json gives no reason for
//   npm run design:check -- --list src/components/vault    shows everything these screens draw by hand, exceptions included
import fs from "node:fs";
import path from "node:path";
import { check, listFinding, readScreens } from "./lib/check.mjs";
import { DESIGN } from "./lib/files.mjs";
import { readOptions } from "./lib/options.mjs";

const { values: opts, positionals } = readOptions({ list: { type: "boolean" } });

if (opts.list) {
  const under = positionals.map((given) => path.relative(path.dirname(DESIGN), path.resolve(given)).replaceAll(path.sep, "/"));
  const missing = positionals.filter((given) => !fs.existsSync(given));
  const findings = readScreens(DESIGN).filter(({ file }) => under.length === 0 || under.includes("") || under.some((path) => file === path || file.startsWith(`${path}/`)));
  if (missing.length > 0) {
    console.error(`There is no ${missing.join(", ")}.`);
    process.exitCode = 2;
  } else console.log([...findings.map(listFinding), `${findings.length} found.`].join("\n"));
} else {
  const problems = await check(DESIGN);
  if (problems.length > 0) {
    console.error(`${problems.join("\n\n")}\n\nThe design system check failed: ${problems.length} to fix. README.md in design-system/ says which name is for what.`);
    process.exitCode = 1;
  } else {
    console.log("The design system holds.");
  }
}
