// @vitest-environment node
import { describe, expect, it } from "vitest";
import { themeNames } from "../lib/classes.mjs";
import { DESIGN } from "../lib/files.mjs";
import { createNames } from "../lib/names.mjs";
import { checkScreen, checkTree, parseScreen } from "../lib/screens.mjs";

const NAMES = themeNames(DESIGN);
const PARTS = 'import { Button } from "@conduit/design-system";\n';
const inScreen = (source) => checkScreen(PARTS + source, "src/Screen.tsx", NAMES).map(({ rule, found }) => `${rule} ${found}`);

const RED = 'restyled-part <Button className="text-danger">';
const SMALL = "raw-size style fontSize: 13";
const BUTTON = "hand-made <button>";

describe("a look that hides behind a name", () => {
  it.each([
    ['const A = () => { const c = "text-danger"; return <Button className={c} />; };', RED],
    ['function A() { let c = "mt-2"; if (bad) c = "text-danger"; return <Button className={c} />; }', RED],
    ['function A() { let c = "mt-2"; c += " text-danger"; return <Button className={c} />; }', RED],
    ['function A({ c = "text-danger" }) { return <Button className={c} />; }', RED],
    ['const { c } = { c: "text-danger" }; <Button className={c} />;', RED],
    ['const tone = (bad) => (bad ? "text-danger" : "mt-2"); <Button className={tone(x)} />;', RED],
    ['function tone(bad) { return ["mt-2", bad && "text-danger"].filter(Boolean).join(" "); } <Button className={tone(x)} />;', RED],
    ['const TONE = { bad: "text-danger", good: "mt-2" }; <Button className={TONE[tone]} />;', RED],
    ['<Button {...{ className: "text-danger" }} />;', RED],
    ['const props = { className: "text-danger" }; <Button {...props} />;', RED],
    ['const Key = Button; <Key className="text-danger" />;', RED],
    ['import * as Parts from "@conduit/design-system"; <Parts.Button className="text-danger" />;', RED],
    ['import { Button as Own } from "../../design-system/components/Button/Button"; <Own className="text-danger" />;', RED],
    ['import { createElement } from "react"; createElement(Button, { className: "text-danger" });', RED],
    ["const box = { fontSize: 13 }; <p style={box} />;", SMALL],
    ["const box = { fontSize: 13 } as const; <><p style={box} /><p style={box} /></>;", SMALL],
    ["const box = useMemo(() => ({ fontSize: 13 }), []); <p style={box} />;", SMALL],
    ["const box: CSSProperties = { fontSize: 13 };", SMALL],
    ["<p style={{ ...rest, ...(small && { fontSize: 13 }) }} />;", SMALL],
    ["const SIZE = 13; <p style={{ fontSize: SIZE }} />;", SMALL],
    ["const fontSize = 13; <p style={{ fontSize }} />;", SMALL],
    ["const props = { style: { fontSize: 13 } }; <p {...props} />;", SMALL],
    ['const Tag = link ? "a" : "button"; <Tag />;', BUTTON],
    ['const ROLE = "button"; <div role={ROLE} />;', 'hand-made <div role="button">'],
    ['<div {...{ role: "button" }} />;', 'hand-made <div role="button">'],
    ['import { createElement as h } from "react"; h("button");', BUTTON],
  ])("finds it once in %s", (source, finding) => {
    expect(inScreen(source)).toEqual([finding]);
  });

  it.each([
    'const M = { a: "mt-1", b: "text-danger" }; <><Button className={M.a} /><p className={M.b} /></>;',
    'const c = "text-danger"; const A = ({ c }) => <Button className={c} />;',
    'const A = () => { const c = "mt-2"; return <Button className={c} />; }; const B = () => { const c = "text-danger"; return <p className={c} />; };',
    'const c = tone === "text-danger" ? "mt-1" : "mt-2"; <Button className={c} />;',
    'const Row = onClick ? Button : "div"; <Row className="mt-2" />;',
    "const Icon = pick(kind); <Icon className=\"text-ink-muted\" style={color.style} />;",
    "const width = rows * 20; <p style={{ width, left: pos.x + 8 }} />;",
  ])("leaves %s alone", (source) => {
    expect(inScreen(source)).toEqual([]);
  });

  it.each([
    "let s = a; s = s + b; s += s; <p className={s} style={s} />;",
    "let a = b, b = a; <Button {...a} className={b} />;",
    "let box = { ...box }; <p style={box} {...box} />;",
    "const f = (n) => cx(f(n - 1)); <Button className={f(1)} />;",
    "let q = `${r}x`; let r = `${q}y`; <p className={q + r} />;",
  ])("does not go round in circles in %s", (source) => {
    expect(inScreen(source)).toEqual([]);
  });
});

describe("a look another file of the app exports", () => {
  const FILES = {
    "src/look.ts": 'export const BAD = "text-danger";\nexport const box = { fontSize: 13 };\nexport const WIDTH = 272;\nexport const INK = "#123456";\nexport { Button as Key } from "@conduit/design-system";\n',
    "src/index.ts": 'export { BAD as RED } from "./look";\n',
  };
  const trees = Object.fromEntries(Object.entries(FILES).map(([file, source]) => [file, parseScreen(source, file)]));
  const names = createNames((from) => trees[`src/${from.slice(2)}.ts`] ?? null);
  const across = (source) => checkTree(parseScreen(source, "src/Screen.tsx"), NAMES, names).map(({ rule, found, line }) => `${line} ${rule} ${found}`);

  it("is found where it is used", () => {
    expect(across(`${PARTS}import { BAD } from "./look";\n<Button className={BAD} />;`)).toEqual([`3 ${RED}`]);
    expect(across(`${PARTS}import { RED } from "./index";\n<Button className={RED} />;`)).toEqual([`3 ${RED}`]);
    expect(across(`import { Key } from "./look";\n<Key className="text-danger" />;`)).toEqual([`2 ${RED}`]);
    expect(across(`import * as look from "./look";\n<p style={look.box} />;`)).toEqual([`2 ${SMALL}`]);
  });

  it("leaves a width the code works with alone, and a color that is on the list of its own file", () => {
    expect(across('import { WIDTH, INK } from "./look";\n<p style={{ width: WIDTH, color: INK }} />;')).toEqual([]);
  });
});
