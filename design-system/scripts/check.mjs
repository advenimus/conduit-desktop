// Checks that the design system holds: npm run design:check
//
//   npm run design:check                                   the rules, the folder's own type check and its page without the app
//   npm run design:check -- --quick                        the rules only, in about a second
//   npm run design:check -- --lower                        writes the smaller number when exceptions.json got shorter
//   npm run design:check -- --list src/components/vault    shows everything these screens draw by hand, exceptions included
//
// The rules fail on anything hand-made that exceptions.json gives no reason for, or a list of reasons that grew.
import { execFile } from "node:child_process";
import fs from "node:fs";
import path from "node:path";
import { check, listFinding, lowerCeiling, readScreens } from "./lib/check.mjs";
import { DESIGN } from "./lib/files.mjs";
import { readOptions } from "./lib/options.mjs";
import { typeProblems } from "./lib/types.mjs";

const MOST_SAID = 4 * 1024 * 1024;

const { values: opts, positionals } = readOptions({ list: { type: "boolean" }, quick: { type: "boolean" }, lower: { type: "boolean" } });

async function rules() {
  const problems = await check(DESIGN);
  return problems.length === 0
    ? { ok: true, said: "screens and parts keep them" }
    : { ok: false, said: `${problems.length} to fix`, details: problems.join("\n\n") };
}

async function types() {
  const problems = await typeProblems(DESIGN);
  return problems.length === 0 ? { ok: true, said: "the folder type checks without the app" } : { ok: false, said: "the folder does not type check without the app", details: problems.join("\n") };
}

/** In a process of its own: the build and the browser run beside the other checks. */
function standalone() {
  return new Promise((resolve) => {
    execFile(process.execPath, [path.join(DESIGN, "scripts", "standalone.mjs")], { maxBuffer: MOST_SAID }, (error, stdout, stderr) => {
      resolve(error ? { ok: false, said: "the folder does not build on its own", details: (stderr + stdout || error.message).trim() } : { ok: true, said: stdout.trim() });
    });
  });
}

async function runChecks() {
  const checks = Object.entries(opts.quick ? { rules } : { rules, types, standalone });
  const results = await Promise.all(checks.map(async ([name, run]) => ({ name, ...(await run().catch((error) => ({ ok: false, said: "could not run", details: error.stack }))) })));
  for (const { name, ok, said, details } of results) console.log(`${ok ? "ok  " : "FAIL"}  ${name}: ${said}${details ? `\n\n${details}\n` : ""}`);
  const failed = results.filter(({ ok }) => !ok).map(({ name }) => name);
  if (failed.length > 0) {
    console.error(`The design system check failed: ${failed.join(", ")}. README.md in design-system/ says which name is for what.`);
    process.exitCode = 1;
  } else {
    console.log(opts.quick ? "The design system's rules hold. The full check also builds the folder on its own." : "The design system holds.");
  }
}

function list() {
  const under = positionals.map((given) => path.relative(path.dirname(DESIGN), path.resolve(given)).replaceAll(path.sep, "/"));
  const missing = positionals.filter((given) => !fs.existsSync(given));
  const findings = readScreens(DESIGN).filter(({ file }) => under.length === 0 || under.includes("") || under.some((path) => file === path || file.startsWith(`${path}/`)));
  if (missing.length > 0) {
    console.error(`There is no ${missing.join(", ")}.`);
    process.exitCode = 2;
  } else console.log([...findings.map(listFinding), `${findings.length} found.`].join("\n"));
}

if (opts.list) list();
else {
  if (opts.lower) {
    const changes = lowerCeiling(DESIGN);
    console.log(changes.length > 0 ? `Lowered exception-ceiling.json: ${changes.join(", ")}.` : "exception-ceiling.json has nothing to lower.");
  }
  await runChecks();
}
