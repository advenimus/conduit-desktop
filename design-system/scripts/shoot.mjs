// Takes pictures of parts from the catalogue, light and dark, in a hidden Chrome: npm run design:shoot Button
//
//   npm run design:shoot Button ListRow
//   npm run design:shoot Button -- --scheme midnight --mode dark
//   npm run design:shoot Button -- --example "Sizes" --zoom 4     one example, closer
//   npm run design:shoot -- --all --out /some/folder
//
// Prints one path for each picture. It fails when a page logs an error.
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createServer } from "vite";
import { visitPages } from "./lib/browser.mjs";
import { DESIGN, listFiles, readText } from "./lib/files.mjs";
import { readOptions } from "./lib/options.mjs";

const VIEW = { width: 1200, height: 900 };
const READY_MS = 60_000;

const { values: opts, positionals } = readOptions({
  all: { type: "boolean", default: false },
  mode: { type: "string" },
  scheme: { type: "string" },
  pack: { type: "string" },
  example: { type: "string" },
  zoom: { type: "string", default: "2" },
  out: { type: "string", default: path.join(os.tmpdir(), "conduit-design-pictures") },
});

const known = ["components", "catalogue/pages"].flatMap((dir) => listFiles(path.join(DESIGN, dir), (file) => file.endsWith(".show.tsx")).map((file) => path.basename(file, ".show.tsx")));

const idsIn = (file) => [...readText(path.join(DESIGN, file)).matchAll(/\bid: "([\w-]+)"/g)].map((match) => match[1]);

function whatIsWrong() {
  if (!opts.all && positionals.length === 0) return "Name at least one part, or use --all.";
  const unknown = positionals.filter((name) => !known.includes(name));
  if (unknown.length > 0) return `The catalogue has no page for ${unknown.join(", ")}. It has ${known.sort().join(", ")}.`;
  if (opts.mode && !["light", "dark"].includes(opts.mode)) return `--mode is light or dark, not "${opts.mode}".`;
  // The catalogue shows its defaults for a name it does not know, and the picture would be of the wrong look.
  for (const [option, ids] of [["scheme", idsIn("schemes.ts")], ["pack", idsIn("icons/types.ts")]]) if (opts[option] && !ids.includes(opts[option])) return `--${option} is one of ${ids.join(", ")}, not "${opts[option]}".`;
  return Number(opts.zoom) > 0 ? null : `--zoom is a number, not "${opts.zoom}".`;
}

const inFileName = (words) => words.toLowerCase().replace(/[^a-z\d]+/g, "-").replace(/^-|-$/g, "");

async function shoot(base, page, { part, mode }, note) {
  const look = Object.fromEntries(Object.entries({ scheme: opts.scheme, pack: opts.pack }).filter(([, value]) => value));
  await page.goto(`${base}?${new URLSearchParams({ part, mode, ...look, bare: "" })}`);
  await page.waitForSelector("html[data-catalogue-ready]", { timeout: READY_MS });
  const file = path.join(opts.out, `${[part, mode, ...Object.values(look), ...(opts.example ? [inFileName(opts.example)] : [])].join("-")}.png`);
  const example = page.locator(`[data-example=${JSON.stringify(opts.example ?? "")}]`);
  if (opts.example && (await example.count()) === 0) {
    note(`no example is called "${opts.example}"`);
    return;
  }
  await (opts.example ? example : page).screenshot({ path: file, animations: "disabled", ...(!opts.example && { fullPage: true }) });
  console.log(file);
}

async function main() {
  const wrong = whatIsWrong();
  if (wrong) {
    console.error(wrong);
    return 2;
  }
  fs.mkdirSync(opts.out, { recursive: true });
  const jobs = (opts.all ? known : positionals).flatMap((part) => (opts.mode ? [opts.mode] : ["light", "dark"]).map((mode) => ({ part, mode })));
  const server = await createServer({
    configFile: path.join(DESIGN, "vite.config.ts"),
    logLevel: "error",
    server: { port: 0, strictPort: false, hmr: false, watch: null },
  });
  try {
    await server.listen();
    const base = `http://localhost:${server.httpServer.address().port}/`;
    const complaints = await visitPages(jobs, (page, job, note) => shoot(base, page, job, note), { nameOf: ({ part, mode }) => `${part} ${mode}`, viewport: VIEW, deviceScaleFactor: Number(opts.zoom) });
    if (complaints.length === 0) return 0;
    console.error(`\n${complaints.length} went wrong:\n${complaints.join("\n")}`);
    return 1;
  } finally {
    await server.close();
  }
}

process.exitCode = await main();
