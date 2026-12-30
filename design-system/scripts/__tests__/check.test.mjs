// @vitest-environment node
import { spawnSync } from "node:child_process";
import fs from "node:fs";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { check, lowerCeiling } from "../lib/check.mjs";
import { fontsLeftOut, tokensWithoutValue } from "../lib/cssClasses.mjs";
import { DESIGN, readJson, readText } from "../lib/files.mjs";
import { makePart, refusal } from "../lib/newPart.mjs";
import { wordsOf } from "../lib/starter.mjs";
import { typeProblems } from "../lib/types.mjs";

const SLOW_MS = 60_000;
const NOT_COPIED = new Set(["node_modules", "dist", "fonts"]);

let elsewhere;
let copy;

beforeAll(() => {
  elsewhere = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "design-check-")));
  copy = path.join(elsewhere, "design-system");
  fs.cpSync(DESIGN, copy, { recursive: true, filter: (file) => !NOT_COPIED.has(path.basename(file)) });
  const packages = path.resolve(path.dirname(createRequire(import.meta.url).resolve("react/package.json")), "..");
  fs.symlinkSync(packages, path.join(elsewhere, "node_modules"), "junction");
}, SLOW_MS);

afterAll(() => fs.rmSync(elsewhere, { recursive: true, force: true }));

const write = (file, text) => {
  fs.mkdirSync(path.dirname(path.join(elsewhere, file)), { recursive: true });
  fs.writeFileSync(path.join(elsewhere, file), text);
};

const EXCEPTIONS = "design-system/scripts/exceptions.json";
const CEILING = "design-system/scripts/exception-ceiling.json";

/** The copy's list of exceptions and the most of each rule it may hold. */
const excuseInCopy = (exceptions, ceiling) => {
  write(EXCEPTIONS, JSON.stringify(exceptions));
  write(CEILING, JSON.stringify(ceiling));
};

/** Puts a screen in an app around the copy for the length of `work`. */
async function withScreen(source, work) {
  write("package.json", "{}");
  write("src/Screen.tsx", source);
  try {
    return await work();
  } finally {
    fs.rmSync(path.join(elsewhere, "src"), { recursive: true });
    excuseInCopy([], {});
  }
}

const checkCli = (...options) => spawnSync(process.execPath, [path.join(copy, "scripts", "check.mjs"), ...options], { cwd: elsewhere, encoding: "utf8" });

describe("npm run design:check", () => {
  it(
    "holds today",
    async () => {
      expect((await check(DESIGN)).join("\n\n")).toBe("");
    },
    SLOW_MS,
  );

  it("names the file, the line and what to use for an import from the app, in code and in CSS", async () => {
    write("design-system/hooks/bad.ts", 'import { a } from "../host";\nimport type { b } from "../../src/types";\nvoid import("electron");\nexport { a, b };\n');
    write("design-system/tokens/bad.css", '@import "./core.css";\n@import "../../src/index.css";\n');
    write("design-system/hooks/reach.ts", 'export const a = import.meta.glob(["../../src/*.ts"]);\nexport const b = new URL("../../src/app.png", import.meta.url);\n');
    write("design-system/tokens/reach.css", '@reference "../../src/index.css";\n@import url(../../src/a.css);\n.a { background: url("../../src/a.png"); }\n');
    const problems = (await check(copy)).join("\n");
    fs.rmSync(path.join(copy, "hooks", "bad.ts"));
    fs.rmSync(path.join(copy, "tokens", "bad.css"));
    fs.rmSync(path.join(copy, "hooks", "reach.ts"));
    fs.rmSync(path.join(copy, "tokens", "reach.css"));
    expect(problems).toContain('design-system/hooks/bad.ts:2  app-import  import from "../../src/types"');
    expect(problems).toContain('design-system/hooks/bad.ts:3  app-import  import from "electron"');
    expect(problems).toContain('design-system/tokens/bad.css:2  app-import  import from "../../src/index.css"');
    expect(problems).toContain("Use a prop, or a new function in host.ts");
    for (const line of ["hooks/reach.ts:1", "hooks/reach.ts:2", "tokens/reach.css:1", "tokens/reach.css:2", "tokens/reach.css:3"]) expect(problems).toContain(`design-system/${line}  app-import`);
    expect(problems.match(/app-import/g)).toHaveLength(8);
  });

  it("asks for a part's page and notes, and empty notes are none", async () => {
    write("design-system/components/Bare/Bare.md", "\n");
    const problems = (await check(copy)).join("\n");
    fs.rmSync(path.join(copy, "components", "Bare"), { recursive: true });
    expect(problems).toContain("design-system/components/Bare/Bare.show.tsx:1  no-show-page");
    expect(problems).toContain("design-system/components/Bare/Bare.md:1  no-notes");
  });

  it("asks for a folder for every part, and for words of its own once a new part has changed", async () => {
    write("design-system/components/Loose.tsx", "export const Loose = () => null;\n");
    makePart(copy, "Started");
    const asMade = (await check(copy)).join("\n");
    write("design-system/components/Started/Started.tsx", "export const Started = () => null;\n");
    const changed = (await check(copy)).join("\n");
    fs.rmSync(path.join(copy, "components", "Loose.tsx"));
    fs.rmSync(path.join(copy, "components", "Started"), { recursive: true });
    fs.copyFileSync(path.join(DESIGN, "index.ts"), path.join(copy, "index.ts"));
    expect(asMade).toContain("design-system/components/Loose.tsx:1  loose-part");
    expect(asMade).not.toContain("starter-text");
    expect(changed).toContain("components/Started/Started.show.tsx:1  starter-text");
    expect(changed).toContain("components/Started/Started.md:1  starter-text");
  });

  it("sees tokens.json fall behind the CSS", async () => {
    const core = readText(path.join(copy, "tokens", "core.css"));
    write("design-system/tokens/core.css", core.replace("--c-row-h: 30px", "--c-row-h: 31px"));
    const problems = (await check(copy)).join("\n");
    write("design-system/tokens/core.css", core);
    expect(problems).toContain("npm run design:tokens");
  });

  it("reads the screens of the app around the folder, and not their tests", async () => {
    write("package.json", "{}");
    excuseInCopy([], {});
    write("src/Screen.tsx", 'export const Screen = () => (\n  <button className="mt-2">Go</button>\n);\n');
    write("src/Screen.test.tsx", 'export const x = <button className="bg-[#fff]" />;\n');
    const problems = await check(copy);
    fs.rmSync(path.join(elsewhere, "src"), { recursive: true });
    expect(problems).toContain("src/Screen.tsx:2  hand-made  <button>\n    Use Button or IconButton; ListRow for a row, MenuItem in a menu.");
    expect(problems.join("\n")).not.toContain("Screen.test");
  });

  it("fails on anything hand-made that exceptions.json gives no reason for", async () => {
    const excuse = { path: "src/Screen.tsx", rule: "hand-made", count: 1, reason: "A color swatch." };
    excuseInCopy([excuse], { "hand-made": 1 });
    const [excused, grown] = await withScreen("export const Screen = () => <button />;\n", async () => {
      const before = await check(copy);
      write("src/Screen.tsx", "export const Screen = () => (\n  <>\n    <button />\n    <button />\n  </>\n);\n");
      return [before, await check(copy)];
    });
    expect(excused).toEqual([]);
    expect(grown).toEqual([expect.stringContaining("src/Screen.tsx:4  hand-made  <button>")]);
  });

  it("fails on a list of exceptions that grew, even with a reason, and says to ask the owner", async () => {
    const excuse = { path: "src/Screen.tsx", rule: "hand-made", count: 2, reason: "A color swatch." };
    excuseInCopy([excuse], { "hand-made": 1 });
    const [problems, lowered, kept] = await withScreen("export const Screen = () => (\n  <>\n    <button />\n    <button />\n  </>\n);\n", async () => [
      await check(copy),
      lowerCeiling(copy),
      readJson(path.join(elsewhere, CEILING)),
    ]);
    expect(problems).toEqual([expect.stringMatching(/excuses 2 hand-made.*allows 1\..*ask the owner.*exception-ceiling\.json/s)]);
    expect(lowered).toEqual([]);
    expect(kept).toEqual({ "hand-made": 1 });
  });

  it("counts a rule the ceiling does not name as allowed none", async () => {
    const excuse = { path: "src/Screen.tsx", rule: "hand-made", count: 1, reason: "A color swatch." };
    excuseInCopy([excuse], {});
    const problems = await withScreen("export const Screen = () => <button />;\n", () => check(copy));
    expect(problems).toEqual([expect.stringMatching(/excuses 1 hand-made.*allows 0\./s)]);
  });

  it("asks for the smaller number when the list got shorter, and --lower writes it", async () => {
    const excuse = { path: "src/Screen.tsx", rule: "hand-made", count: 1, reason: "A color swatch." };
    excuseInCopy([excuse], { "hand-made": 3, "raw-color": 2 });
    const [before, run, written, after] = await withScreen("export const Screen = () => <button />;\n", async () => {
      const first = await check(copy);
      const cli = checkCli("--quick", "--lower");
      return [first, cli, readJson(path.join(elsewhere, CEILING)), await check(copy)];
    });
    expect(before).toHaveLength(2);
    expect(before[0]).toContain("npm run design:check -- --lower");
    expect(run.status, run.stdout + run.stderr).toBe(0);
    expect(run.stdout).toContain("hand-made 3 to 1");
    expect(run.stdout).toContain("raw-color 2 to 0");
    expect(written).toEqual({ "hand-made": 1 });
    expect(after).toEqual([]);
  });

  it("names a package that package.json does not declare, and keeps devDependencies out of what ships", async () => {
    const tools = 'import "vitest";\n';
    write("design-system/hooks/pkg.ts", 'import "@xterm/xterm/css/xterm.css";\nimport "react-dom/client";\nimport "node:path";\n' + tools);
    write("design-system/tokens/pkg.css", '@import "tailwindcss";\n@import "tw-animate-css";\n@import "core.css";\n');
    for (const file of ["hooks/pkg.test.ts", "hooks/pkg.show.tsx", "catalogue/pkg.ts", "scripts/pkg.mjs"]) write(`design-system/${file}`, tools);
    const problems = (await check(copy)).join("\n");
    for (const file of ["hooks/pkg.ts", "tokens/pkg.css", "hooks/pkg.test.ts", "hooks/pkg.show.tsx", "catalogue/pkg.ts", "scripts/pkg.mjs"]) fs.rmSync(path.join(copy, file));
    const named = [...problems.matchAll(/design-system\/(\S+)  undeclared-package  import from "([^"]+)"/g)].map((match) => `${match[1]} ${match[2]}`);
    expect(named).toEqual(["hooks/pkg.ts:1 @xterm/xterm/css/xterm.css", "hooks/pkg.ts:4 vitest", "tokens/pkg.css:2 tw-animate-css"]);
  });

  it("names the color, the scheme, the mode and the ratio of a color too faint to read", async () => {
    const core = readText(path.join(copy, "tokens", "core.css"));
    write("design-system/tokens/core.css", core.replace("--c-ink-muted: #6b6b6b;", "--c-ink-muted: #aaaaaa;"));
    const problems = (await check(copy)).join("\n");
    write("design-system/tokens/core.css", core);
    expect(problems).toMatch(/design-system\/tokens: ink-muted on canvas in modern light is 2\.\d\d to 1, and needs 4\.5 to 1\./);
    expect(problems).not.toContain("in modern dark");
  });
});

describe("the folder on its own", () => {
  const APP_GLOBAL = 'export const vault = () => window.electron.invoke("vault_status");\n';

  it(
    "type checks without the app today",
    async () => {
      expect(await typeProblems(DESIGN)).toEqual([]);
    },
    SLOW_MS,
  );

  it(
    "has a type check that names a part reaching for what only the app has",
    async () => {
      write("design-system/hooks/needsApp.ts", APP_GLOBAL);
      const problems = await typeProblems(copy);
      fs.rmSync(path.join(copy, "hooks", "needsApp.ts"));
      expect(problems.join("\n")).toMatch(/hooks\/needsApp\.ts.*electron/);
    },
    SLOW_MS,
  );

  it(
    "is part of npm run design:check: a line for each result, and a page that cannot be built fails it",
    () => {
      excuseInCopy([], {});
      write("design-system/hooks/needsApp.ts", APP_GLOBAL);
      write("design-system/components/Button/fromApp.ts", 'export { api } from "@/lib/api";\n');
      write("design-system/index.ts", `${readText(path.join(DESIGN, "index.ts"))}export * from "./components/Button/fromApp";\n`);
      const full = checkCli();
      const quick = checkCli("--quick");
      fs.rmSync(path.join(copy, "hooks", "needsApp.ts"));
      fs.rmSync(path.join(copy, "components", "Button", "fromApp.ts"));
      fs.copyFileSync(path.join(DESIGN, "index.ts"), path.join(copy, "index.ts"));
      expect(full.status).toBe(1);
      expect(full.stdout).toMatch(/^FAIL {2}rules/m);
      expect(full.stdout).toMatch(/^FAIL {2}types/m);
      expect(full.stdout).toMatch(/^FAIL {2}standalone/m);
      expect(full.stdout).toContain("@/lib/api");
      expect(quick.status).toBe(1);
      expect(quick.stdout).toMatch(/^FAIL {2}rules/m);
      expect(quick.stdout).not.toMatch(/types|standalone:/);
    },
    SLOW_MS,
  );
});

describe("tokens.json", () => {
  const tokens = readJson(path.join(DESIGN, "tokens", "tokens.json"));

  it("holds final values: mixed colors worked out, and what a scheme changes", () => {
    expect(tokens.shared["--c-text-body"]).toBe("13px");
    expect(tokens.light["--c-line"]).toBe("#1717171a");
    expect(tokens.dark["--c-sheet"]).toBe("#121212");
    expect(tokens.schemes.midnight.dark["--c-sheet"]).toBe("#000000");
    expect(tokens.schemes.ocean.light).not.toHaveProperty("--c-sheet");
    expect(tokens.tailwind["color-canvas"]).toBe("--c-canvas");
    expect(JSON.stringify(tokens)).not.toMatch(/var\(|color-mix/);
  });
});

describe("the built stylesheet of a page that installed the folder", () => {
  it("is asked for every font by its whole name, and for a value behind every token", () => {
    const css = '@font-face { src: url("./Inter-Italic-AbC_-12x.woff2") } .a { color: var(--c-ink); --c-ink: red; background: var(--c-gone) }';
    expect(fontsLeftOut(css, ["Inter.woff2", "Inter-Italic.woff2"])).toEqual(["Inter.woff2"]);
    expect(tokensWithoutValue(css)).toEqual(["--c-gone"]);
  });
});

describe("npm run design:new", () => {
  it("writes a name as words, and keeps a short form in capitals", () => {
    expect(["SessionPicker", "SSHKeyList", "TOTPCode"].map(wordsOf)).toEqual(["Session picker", "SSH key list", "TOTP code"]);
  });

  it("refuses a name that is taken or not in PascalCase, and a group the catalogue lacks", () => {
    expect(refusal(DESIGN, undefined, "Content")).toContain("Name the part");
    for (const name of ["button", "session-picker", "Session Picker", "BUTTON", "../Oops"]) expect(refusal(DESIGN, name, "Content"), name).toContain("PascalCase");
    for (const name of ["Button", "LISTrow", "MenuItem", "Color", "Shared"]) expect(refusal(DESIGN, name, "Content"), name).toContain("is taken");
    for (const name of ["Row", "Column", "States"]) expect(refusal(DESIGN, name, "Content"), name).toContain("every new part uses that name");
    expect(refusal(DESIGN, "NewProbe", "Nope")).toContain("no group");
    expect(refusal(DESIGN, "NewProbe", "Patterns")).toBeNull();
  });

  it(
    "makes a part that passes its own test and the check, and is in the catalogue with no other edit",
    async () => {
      expect(makePart(copy, "NewProbe")).toHaveLength(5);
      expect((await check(copy)).join("\n")).not.toContain("NewProbe");
      const vitest = path.join(elsewhere, "node_modules", "vitest", "vitest.mjs");
      const run = spawnSync(process.execPath, [vitest, "run", "--root", copy, "components/NewProbe", "catalogue/catalogue.test.tsx", "-t", "NewProbe", "--reporter=verbose"], { cwd: copy, encoding: "utf8" });
      expect(run.status, run.stdout + run.stderr).toBe(0);
      expect(run.stdout).toContain("draws NewProbe without a console error");
      expect(run.stdout).toMatch(/Tests\s+3 passed/);
    },
    SLOW_MS,
  );
});
