// Proves the design system needs nothing from the app: npm run design:standalone, and part of npm run design:check
//
// It copies catalogue/standalone to a folder outside the repo, installs a copy of the design system there as a package,
// builds the page, and opens every part in a hidden Chrome. Only what the packages ask for in package.json is there to
// find, so a missing dependency fails too. Takes up to half a minute. --keep leaves the folder for a look.
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { build, preview } from "vite";
import { visitPages } from "./lib/browser.mjs";
import { classesIn, classesPartsNeed, fontsLeftOut, tokensWithoutValue } from "./lib/cssClasses.mjs";
import { DESIGN, listFiles, partNames, readJson, readText } from "./lib/files.mjs";
import { readOptions } from "./lib/options.mjs";

const NAME = "@conduit/design-system";
const PAGE = path.join(DESIGN, "catalogue", "standalone");
const NOT_INSTALLED = new Set(["node_modules", "dist"]);
const READY_MS = 30_000;
const SHOWN = 30;

/** Classes that are marks and not styles: one the app's page reads (it stops text from being selected), and one icon set's own names. */
const ONLY_A_MARK = /^(?:allow-select|lucide(?:-[\w-]+)?)$/;

const { values: opts } = readOptions({ keep: { type: "boolean", default: false } });

/** Copies the page and the design system, and links the packages both ask for: those are third parties, not what is tested. */
function install(page) {
  const packages = path.resolve(path.dirname(createRequire(path.join(DESIGN, "index.ts")).resolve("react/package.json")), "..");
  const installed = path.join(page, "node_modules", NAME);
  const copy = (from, to) => fs.cpSync(from, to, { recursive: true, filter: (file) => !NOT_INSTALLED.has(path.basename(file)) });
  copy(PAGE, page);
  // Vite reads every .html under the catalogue when it starts, and there this page's packages are not installed.
  fs.renameSync(path.join(page, "index.html.template"), path.join(page, "index.html"));
  copy(DESIGN, installed);
  const wanted = { ...readJson(path.join(DESIGN, "package.json")).peerDependencies, ...readJson(path.join(PAGE, "package.json")).devDependencies };
  for (const name of Object.keys(wanted)) {
    const link = path.join(page, "node_modules", name);
    fs.mkdirSync(path.dirname(link), { recursive: true });
    fs.symlinkSync(path.join(packages, name), link, "junction");
  }
  return installed;
}

function checkFonts(installed, assets, css) {
  const linked = [...css.matchAll(/url\(["']?([^"')]+\.woff2)["']?\)/g)].map((match) => path.basename(match[1]));
  const missing = linked.filter((file) => !fs.existsSync(path.join(assets, file))).map((file) => `the built CSS asks for the font ${file}, which is not there`);
  const left = fontsLeftOut(css, listFiles(path.join(installed, "fonts"), (file) => file.endsWith(".woff2")));
  return [...missing, ...left.map((file) => `the font ${file} did not make it into the built CSS`)];
}

/** Opens one part and lists what its elements ask for and do not get. */
async function openPart(base, styled, page, part, note) {
  // A part that throws never gets ready, and waiting out the time for each would take minutes.
  const crashed = new Promise((_, reject) => page.once("pageerror", reject));
  crashed.catch(() => {});
  await page.goto(`${base}?part=${part}`);
  await Promise.race([page.waitForSelector("html[data-page-ready]", { timeout: READY_MS }), crashed]);
  const { classes, examples, fonts } = await page.evaluate(async () => ({
    classes: [...new Set([...document.body.querySelectorAll("*")].flatMap((element) => [...element.classList]))],
    examples: document.querySelectorAll("[data-example]").length,
    fonts: (await Promise.allSettled([...document.fonts].map((face) => face.load()))).flatMap(({ status }, i) => (status === "rejected" ? [`${[...document.fonts][i].family} ${[...document.fonts][i].weight}`] : [])),
  }));
  if (examples === 0) note("nothing was drawn");
  for (const font of fonts) note(`the font ${font} does not load`);
  for (const name of classes.filter((name) => !styled.has(name) && !ONLY_A_MARK.test(name))) note(`no style for the class ${name}`);
}

async function checkPage(page) {
  const installed = install(page);
  const parts = partNames(installed);
  await build({ root: page, logLevel: "error" });
  const assets = path.join(page, "dist", "assets");
  const css = listFiles(assets, (file) => file.endsWith(".css")).map((file) => readText(path.join(assets, file))).join("\n");
  const styled = classesIn(css);
  const unstyled = (await classesPartsNeed(DESIGN)).filter((name) => !styled.has(name));

  const server = await preview({ root: page, logLevel: "error", preview: { host: "127.0.0.1", port: 0, strictPort: false } });
  try {
    const base = `http://127.0.0.1:${server.httpServer.address().port}/`;
    const complaints = await visitPages(parts, (tab, part, note) => openPart(base, styled, tab, part, note));
    return { parts, problems: [...unstyled.map((name) => `the built CSS has no rule for ${name}, which a part uses`), ...tokensWithoutValue(css).map((token) => `a class reads ${token}, which only app.css declares, or nothing does`), ...checkFonts(installed, assets, css), ...complaints] };
  } finally {
    await server.close();
  }
}

const page = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "design-standalone-")));
try {
  const { parts, problems } = await checkPage(page);
  if (problems.length > 0) {
    const more = problems.length > SHOWN ? `\nand ${problems.length - SHOWN} more` : "";
    console.error(`${problems.slice(0, SHOWN).join("\n")}${more}\n\nThe design system does not stand alone yet: ${problems.length} to fix.`);
    process.exitCode = 1;
  } else {
    console.log(`The design system stands alone: ${parts.length} parts drawn in a page without the app.`);
  }
} catch (error) {
  // A build that stops says what it could not find, and a missing Chrome says how to get one. The stack is only the tool's own.
  console.error(`${error.message}\n\nThe design system does not stand alone yet: the page could not be built or opened.`);
  process.exitCode = 1;
} finally {
  if (opts.keep) console.log(page);
  else fs.rmSync(page, { recursive: true, force: true });
}
