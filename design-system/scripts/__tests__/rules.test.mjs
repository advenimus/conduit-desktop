// @vitest-environment node
import { describe, expect, it } from "vitest";
import { themeNames } from "../lib/classes.mjs";
import { DESIGN } from "../lib/files.mjs";
import { applyExceptions } from "../lib/exceptions.mjs";
import { checkScreen } from "../lib/screens.mjs";
import { checkStylesheet } from "../lib/styles.mjs";

const NAMES = themeNames(DESIGN);
const inScreen = (source) => checkScreen(source, "src/Screen.tsx", NAMES).map(({ rule, found }) => `${rule} ${found}`);
const PARTS = 'import { Button, Card, Spinner, TextInput } from "@conduit/design-system";\n';

describe("a value of its own in a screen", () => {
  it.each([
    ['<p className="text-[13px]" />', "raw-size text-[13px]"],
    ['<p className="mt-2 hover:bg-[#fff]" />', "raw-color hover:bg-[#fff]"],
    ['<p className="text-red-500" />', "raw-color text-red-500"],
    ['<p className="bg-black/40" />', "raw-color bg-black/40"],
    ['<p className="text-conduit-400" />', "raw-color text-conduit-400"],
    ['<p className="bg-[color-mix(in_srgb,var(--c-ink),red)]" />', "raw-color bg-[color-mix(in_srgb,var(--c-ink),red)]"],
    ['<p className="w-[calc(100%-8px)]" />', "raw-size w-[calc(100%-8px)]"],
    ['<p className="[font-size:11px]" />', "raw-size [font-size:11px]"],
    ['<p className="rounded-[5px]" />', "raw-corner rounded-[5px]"],
    ['<p className="shadow-[0_0_4px_var(--c-ink)]" />', "raw-shadow shadow-[0_0_4px_var(--c-ink)]"],
    ['<p className="font-[Georgia]" />', "raw-font font-[Georgia]"],
    ['<p className="bg-[red]" />', "raw-color bg-[red]"],
    ['<p className="[color:white]" />', "raw-color [color:white]"],
    ['<p className="bg-linear-[25deg,red_5%,var(--c-ink)]" />', "raw-color bg-linear-[25deg,red_5%,var(--c-ink)]"],
    ['<p className="bg-[var(--c-gone,red)]" />', "raw-color bg-[var(--c-gone,red)]"],
    ['<p className="inset-ring-red-500" />', "raw-color inset-ring-red-500"],
    ['<p className="text-mauve-500" />', "raw-color text-mauve-500"],
    ['<p className="text-[length:.8rem]" />', "raw-size text-[length:.8rem]"],
    ['<p className="text-[small]" />', "raw-size text-[small]"],
    ['<p className="text-body/[13px]" />', "raw-size text-body/[13px]"],
    ['<p className="w-[10pt]" />', "raw-size w-[10pt]"],
    ['<p className="text-sm" />', "raw-size text-sm"],
    ['<p className="rounded-t-2xl" />', "raw-corner rounded-t-2xl"],
    ['<p className="shadow-md" />', "raw-shadow shadow-md"],
    ['<p className="drop-shadow-lg" />', "raw-shadow drop-shadow-lg"],
    ['<p className="font-serif" />', "raw-font font-serif"],
    ["<p className={`text-[${size}px]`} />", "raw-size text-[1px]"],
    ['<p className={"text-[" + 13 + "px]"} />', "raw-size text-[13px]"],
    ["<p style={{ fontSize: 13 }} />", "raw-size style fontSize: 13"],
    ['<p style={{ font: "500 13px Georgia" }} />', "raw-font style font: 500 13px Georgia"],
    ["<p style={{ fontWeight: 650 }} />", "raw-font style fontWeight: 650"],
    ['<p style={{ border: "1px solid red" }} />', "raw-color style border: 1px solid red"],
    ['<p style={{ background: "linear-gradient(red, blue)" }} />', "raw-color style background: linear-gradient(red, blue)"],
    ['<p style={{ filter: "drop-shadow(0 0 4px #000)" }} />', "raw-color style filter: drop-shadow(0 0 4px #000)"],
    ['<p style={{ color: "tomato" }} />', "raw-color style color: tomato"],
    ['<p style={{ gridTemplateColumns: "200px 1fr" }} />', "raw-size style gridTemplateColumns: 200px 1fr"],
    ["<p style={{ width: `${240}px` }} />", "raw-size style width: 240px"],
    ['<p style={{ ["fontSize"]: 13 }} />', "raw-size style fontSize: 13"],
    ['el.style.color = "white";', "raw-color style color: white"],
    ['el.style.setProperty("font-size", "13px");', "raw-size style font-size: 13px"],
    ['el.setAttribute("style", "border-radius: 4px");', "raw-corner style border-radius: 4px"],
    ['Object.assign(el.style, { fontSize: "13px" });', "raw-size style fontSize: 13px"],
    ['context.fillStyle = "white";', "raw-color style color: white"],
    ["<style>{`.a { color: #fff; }`}</style>", "raw-color color: #fff"],
    ['<text fontSize="13" />', 'raw-size fontSize="13"'],
    ["<p style={{ height: open ? 40 : 0 }} />", "raw-size style height: 40"],
    ['<p style={{ fontFamily: "Georgia" }} />', "raw-font style fontFamily: Georgia"],
    ['<p style={{ color: "white" }} />', "raw-color style color: white"],
    ['<path fill="black" />', 'raw-color fill="black"'],
    ['const COLORS = ["#ff0000"];', "raw-color #ff0000"],
    ["const line = `1px solid rgb(0 0 0 / 0.2)`;", "raw-color 1px solid rgb(0 0 0 / 0.2)"],
  ])("finds it in %s", (source, finding) => {
    expect(inScreen(source)).toEqual([finding]);
  });

  it.each([
    '<p className="text-body text-ink-muted rounded-md shadow-overlay bg-(--c-line) w-80" />',
    '<p className="rounded-[var(--c-radius-md)] grid-cols-[auto_1fr] max-w-[80%] max-h-[40vh] transition-[color]" />',
    '<p className="max-[32rem]:hidden @max-[300px]:hidden h-px" />',
    "<p style={{ width, height: `${rows * 20}px`, paddingLeft: 8 + depth * 16, opacity: 0.5, zIndex: 40 }} />",
    '<p style={{ fontFamily: stack, color: "var(--c-ink)", width: "100%" }} />',
    '<TextInput placeholder="#ffffff" />',
    '<a href="#abc">Issue #123, see rgb</a>',
    'const words = "Fixed in #1234, see #face for more";',
    "// text-[13px] and #ffffff\nconst x = 1;",
    'import { a } from "./#fff";',
    '<p style={{ height: "1px", top: "0px", animationName: "red", gridArea: "gold", background: "url(red.png)" }} />',
    '<p style={{ color: "currentColor", border: "none", flex: 2, gridColumn: 3, font: "inherit", fontSize: size }} />',
    'const fill = "white"; send({ color: "red", background: "blue" });',
    'el.style.width = "100%"; el.style.left = `${x}px`; el.style.color = ""; el.style.setProperty("--x", "4px"); context.font = `72px ${stack}`;',
    '<p className="content-[\'#fff\'] [grid-area:gold] bg-[url(/red.png)] rounded-none shadow-none bg-ink/[0.35]" />',
    "<p className={`grid-cols-[${first}_1fr] w-${n}`} />",
    "<style>{`@media {`}</style>; el.style.cssText = '}';",
  ])("leaves %s alone", (source) => {
    expect(inScreen(source)).toEqual([]);
  });
});

describe("a control made by hand", () => {
  it("finds the element, or the role on another element, once", () => {
    expect(inScreen('<button role="menuitem">Copy</button>')).toEqual(["hand-made <button>"]);
    expect(inScreen('<div role="dialog" />')).toEqual(['hand-made <div role="dialog">']);
    expect(inScreen('<div role={picked ? "menuitem" : undefined} />')).toEqual(['hand-made <div role="menuitem">']);
    expect(inScreen('createElement("button", null)')).toEqual(["hand-made <button>"]);
    expect(inScreen("<><input /><select /><textarea /><dialog /><menu /></>")).toHaveLength(5);
    expect(inScreen('<input type={many ? "file" : "text"} />')).toEqual(["hand-made <input>"]);
    expect(inScreen('<><div contentEditable /><div aria-modal="true" /><div role="listbox" /></>')).toHaveLength(3);
  });

  it("leaves what no part replaces, and other components, alone", () => {
    expect(inScreen('<><input type="file" /><input type="hidden" /><div role="status" /><Row role="button" /></>')).toEqual([]);
    expect(inScreen('<><input type={many ? "file" : "hidden"} /><div contentEditable={false} aria-modal="false" /></>')).toEqual([]);
    expect(inScreen('document.createElement("button")')).toEqual([]);
  });
});

describe("className on a shared part", () => {
  it("finds a color, size, corner, font or shadow, also through cx, a choice and a constant of the file", () => {
    expect(inScreen(`${PARTS}<Button className="mt-2 text-danger" />`)).toEqual(['restyled-part <Button className="text-danger">']);
    expect(inScreen(`${PARTS}<Button className={cx("mt-2", wide && "h-10", tall ? "rounded-lg" : "shadow-raised")} />`)).toEqual([
      'restyled-part <Button className="h-10">',
      'restyled-part <Button className="rounded-lg">',
      'restyled-part <Button className="shadow-raised">',
    ]);
    expect(inScreen(`${PARTS}const CODE = "font-mono text-meta";\n<TextInput className={CODE} />`)).toHaveLength(2);
    expect(inScreen('import { Button as Key } from "@conduit/design-system";\n<Key className="bg-well" />')).toEqual(['restyled-part <Button className="bg-well">']);
  });

  it("finds a look given in style, in another class prop, or by a property's own name", () => {
    expect(inScreen(`${PARTS}<Button style={{ background: "var(--c-well)", marginTop: 4 * n }} />`)).toEqual(['restyled-part <Button style="background: var(--c-well)">']);
    expect(inScreen(`${PARTS}<TextInput wrapperClassName="mt-2 bg-well" />`)).toEqual(['restyled-part <TextInput wrapperClassName="bg-well">']);
    expect(inScreen(`${PARTS}<Button className="[color:var(--c-danger)] text-(color:--c-danger) uppercase" />`)).toHaveLength(3);
  });

  it("lets a screen place a part and set the room inside a card", () => {
    expect(inScreen(`${PARTS}<Button className="mt-2 w-52 min-w-0 flex-1 self-start h-full opacity-0 text-center" />`)).toEqual([]);
    expect(inScreen(`${PARTS}<Card className="space-y-2 p-4" />`)).toEqual([]);
  });

  it("lets a drawing or a spinner take its color from the words around it, and leaves the app's own parts alone", () => {
    expect(inScreen(`${PARTS}<Spinner className="text-meta text-ink-muted" />`)).toEqual([]);
    expect(inScreen('import { Panel } from "./Panel";\n<Panel className="bg-well" />')).toEqual([]);
  });
});

describe("a stylesheet of the app", () => {
  const inStyles = (css) => checkStylesheet(css, "src/x.css").map(({ rule, line }) => `${line} ${rule}`);

  it("may lay out in pixels, and takes colors, type, corners and shadows from the tokens", () => {
    expect(inStyles(".a { height: 4px; border-radius: var(--c-radius-md); color: var(--c-ink); box-shadow: var(--c-shadow-raised); }")).toEqual([]);
    expect(inStyles(".a { color: #fff;\n font: 500 13px/18px var(--c-font-ui);\n font-family: Georgia;\n border-radius: 3px;\n box-shadow: 0 1px 2px var(--c-ink); }")).toEqual([
      "1 raw-color",
      "2 raw-size",
      "3 raw-font",
      "4 raw-corner",
      "5 raw-shadow",
    ]);
  });

  it("finds a color by its name, @apply, and sizes in rem", () => {
    expect(inStyles(".a { color: white; }\n.a { @apply mt-2 text-[13px]; }\n.a { font-size: .8rem; }\n.a { border-radius: 1rem; }\n.a { font-weight: 650; }")).toEqual([
      "1 raw-color",
      "2 raw-size",
      "3 raw-size",
      "4 raw-corner",
      "5 raw-font",
    ]);
    expect(inStyles(".a { border-radius: 50%; font-size: 1em; background: url(red.png); color: transparent; transition: color 1s; }")).toEqual([]);
  });
});

describe("the list of exceptions", () => {
  const finding = (file, rule, found = "x") => ({ file, rule, found, line: 1, use: "y" });
  const two = [finding("a.tsx", "hand-made"), finding("a.tsx", "hand-made")];

  it("an exception covers its count and no more, says why, and goes when it covers nothing", () => {
    const excuse = { path: "a.tsx", rule: "hand-made", count: 1, reason: "A color swatch." };
    expect(applyExceptions(two, [excuse])).toEqual({ findings: [two[1]], problems: [] });
    expect(applyExceptions(two, [{ ...excuse, reason: " " }]).problems).toEqual(["exceptions.json gives no reason for a.tsx, hand-made."]);
    expect(applyExceptions(two, [{ ...excuse, match: "zzz" }]).problems[0]).toContain("there are 0");
  });

  it("excuses nothing for an exception without a whole count of 1 or more", () => {
    const two = [1, 2].map((line) => ({ file: "a.tsx", line, rule: "hand-made", found: "<button>" }));
    for (const count of [undefined, 0, -1, 1.5, "2"]) {
      const { findings, problems } = applyExceptions(two, [{ path: "a.tsx", rule: "hand-made", count, reason: "A swatch." }]);
      expect(findings, String(count)).toEqual(two);
      expect(problems, String(count)).toEqual(["exceptions.json needs a count of 1 or more for a.tsx, hand-made."]);
    }
  });
});
