/** The CSS in tokens/ as values: tokens.json for tools that cannot read CSS, and the contrast the contract asks for. The CSS stays the source. */
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { runnerImport } from "vite";
import { readText } from "./files.mjs";

const NOTE = "Written by npm run design:tokens from the CSS in this folder. Change the CSS, never this file.";
const SYSTEMS = ["macos", "windows", "linux"];
const SOURCES = ["core.css", "app.css", "schemes.css"];

const jsonFile = (design) => path.join(design, "tokens", "tokens.json");

/** The reading of the CSS and the contract that the token tests use too. They are TypeScript, so Vite loads them. */
async function load(design, file) {
  const { module } = await runnerImport(path.join(design, "scripts", "lib", file), { configFile: false, root: design, logLevel: "error" });
  return module;
}

const readRules = (design, css) => css.tokenRules(postcss.parse(SOURCES.map((file) => readText(path.join(design, "tokens", file))).join("\n")));

function valuesOn({ cascade, TokenResolver, toHex }, rules, state) {
  const declared = cascade(rules, state);
  const resolver = new TokenResolver(declared);
  const spelledOut = (name, seen = []) => {
    if (seen.includes(name)) throw new Error(`These tokens point at each other: ${[...seen, name].join(", ")}`);
    if (!declared.has(name)) throw new Error(`${seen.at(-1)} reads ${name}, which no stylesheet declares`);
    return declared.get(name).replace(/var\((--[\w-]+)\)/g, (_, inner) => spelledOut(inner, [...seen, name]));
  };
  const isColor = (text) => /^(?:#[\da-f]+|(?:rgba?|color-mix)\(.*\)|transparent)$/i.test(text);
  return new Map([...declared.keys()].map((name) => [name, isColor(spelledOut(name)) ? toHex(resolver.color(name)).toLowerCase() : spelledOut(name).replace(/\s+/g, " ")]));
}

const changedFrom = (base, values) => Object.fromEntries([...values].filter(([name, value]) => base.get(name) !== value));

/** The names Tailwind gives the tokens: { "color-canvas": "--c-canvas" } makes bg-canvas. */
function tailwindNames(design) {
  const css = ["theme.css", "app.css"].map((file) => readText(path.join(design, "tokens", file))).join("\n");
  return Object.fromEntries([...css.matchAll(/--([a-z][\w-]*): var\((--c-[\w-]+)\);/g)].filter(([, name]) => !name.startsWith("c-")).map(([, name, token]) => [name, token]));
}

export async function buildTokens(design) {
  const css = await load(design, "cssTokens.ts");
  const rules = readRules(design, css);
  const schemes = [...new Set(rules.flatMap(({ selector }) => [...selector.matchAll(/data-scheme="([\w-]+)"/g)].map((match) => match[1])))];
  const on = (state) => valuesOn(css, rules, state);

  const light = on({ mode: "light" });
  const dark = on({ mode: "dark" });
  const same = new Map([...light].filter(([name, value]) => dark.get(name) === value));
  return {
    note: NOTE,
    shared: Object.fromEntries(same),
    light: changedFrom(same, light),
    dark: changedFrom(same, dark),
    schemes: Object.fromEntries(schemes.map((scheme) => [scheme, { light: changedFrom(light, on({ mode: "light", scheme })), dark: changedFrom(dark, on({ mode: "dark", scheme })) }])),
    systems: Object.fromEntries(SYSTEMS.map((os) => [os, changedFrom(light, on({ mode: "light", os }))])),
    tailwind: tailwindNames(design),
  };
}

const asText = (tokens) => `${JSON.stringify(tokens, null, 2)}\n`;

export async function writeTokens(design) {
  fs.writeFileSync(jsonFile(design), asText(await buildTokens(design)));
  return jsonFile(design);
}

export async function tokensAreCurrent(design) {
  return fs.existsSync(jsonFile(design)) && readText(jsonFile(design)) === asText(await buildTokens(design));
}

export async function contrastProblems(design) {
  const { SCHEME_IDS, MODES, contrastFailures } = await load(design, "tokenContract.ts");
  const rules = readRules(design, await load(design, "cssTokens.ts"));
  return SCHEME_IDS.flatMap((scheme) => MODES.flatMap((mode) => contrastFailures(rules, { scheme, mode }))).map((failure) => `design-system/tokens: ${failure}.`);
}
