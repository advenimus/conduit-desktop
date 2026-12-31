import { afterEach, describe, expect, it } from "vitest";
import { installStateMirror, mirrorRules, MIRROR_STYLE_ID, REDUCED_MOTION_STYLE_ID, reducedMotionRules, setReducedMotion } from "./stateMirror";

afterEach(() => {
  for (const id of [MIRROR_STYLE_ID, REDUCED_MOTION_STYLE_ID]) document.getElementById(id)?.remove();
});

describe("state mirror with nested rules", () => {
  it("follows Tailwind's nested variant rules (dev output) and keeps the parent selector as context", () => {
    const decl = (cssText: string) => ({ cssText });
    const rules = [
      {
        name: "utilities",
        cssRules: [
          { selectorText: ".focus-within\\:outline", style: decl(""), cssRules: [{ selectorText: "&:focus-within", style: decl("outline-style: solid;") }] },
          {
            selectorText: ".hover\\:bg-hover",
            style: decl(""),
            cssRules: [{ media: {}, conditionText: "(hover: hover)", cssRules: [{ selectorText: "&:hover", style: decl("background-color: red;") }] }],
          },
          { selectorText: ".a:hover", style: decl("color: blue;"), cssRules: [{ selectorText: "& .b", style: decl("color: green;") }] },
          { selectorText: ".plain", style: decl("color: black;"), cssRules: [{ selectorText: "& .c", style: decl("color: gray;") }] },
          {
            // Chrome: &:hover { @media (hover: hover) { declarations } } holds a nested-declarations rule.
            selectorText: ".hover\\:text-ink",
            style: decl(""),
            cssRules: [{ selectorText: "&:hover", style: decl(""), cssRules: [{ media: {}, conditionText: "(hover: hover)", cssRules: [{ style: decl("color: white;") }] }] }],
          },
          { selectorText: ".still", style: decl(""), cssRules: [{ media: {}, conditionText: "(hover: hover)", cssRules: [{ style: decl("color: gray;") }] }] },
          {
            // An escaped colon in a class name is not a pseudo-class.
            selectorText: ".enabled\\:hover\\:bg-x",
            style: decl(""),
            cssRules: [{ selectorText: "&:enabled", style: decl(""), cssRules: [{ selectorText: "&:hover", style: decl("background: gray;") }] }],
          },
        ],
      },
    ];
    expect(mirrorRules(rules)).toEqual([
      "@layer utilities { .focus-within\\:outline { &:is([data-force~=\"focus\"], :has([data-force~=\"focus\"])) { outline-style: solid; } } }",
      "@layer utilities { .hover\\:bg-hover { @media (hover: hover) { &[data-force~=\"hover\"] { background-color: red; } } } }",
      "@layer utilities { .a[data-force~=\"hover\"] { color: blue; } }",
      "@layer utilities { .a[data-force~=\"hover\"] { & .b { color: green; } } }",
      "@layer utilities { .hover\\:text-ink { &[data-force~=\"hover\"] { @media (hover: hover) { color: white; } } } }",
      "@layer utilities { .enabled\\:hover\\:bg-x { &:enabled { &[data-force~=\"hover\"] { background: gray; } } } }",
    ]);
  });
});

describe("state mirror", () => {
  it("copies state rules onto the data-force attribute, keeping @media, and skips negated states", () => {
    const style = document.createElement("style");
    style.textContent = [
      "button:focus-visible { outline: 1px solid red; }",
      ".wrap:focus-within { color: blue; }",
      "@media (hover: hover) { .row:hover { background: green; } }",
      ".tab:not(:hover) .x { opacity: 0; }",
      ".plain { color: black; }",
    ].join("\n");
    document.head.appendChild(style);
    expect(installStateMirror()).toBe(3);
    const mirror = document.getElementById(MIRROR_STYLE_ID)?.textContent ?? "";
    expect(mirror).toContain("button[data-force~=\"focus\"]");
    expect(mirror).toContain(".wrap:is([data-force~=\"focus\"], :has([data-force~=\"focus\"]))");
    expect(mirror).toMatch(/@media \(hover: hover\) \{ \.row\[data-force~="hover"\]/);
    expect(mirror).not.toContain(".tab");
    style.remove();
  });
});

describe("the reduced motion switch", () => {
  it("takes the rules for reduced motion out of their @media, and nothing else", () => {
    const decl = (cssText: string) => ({ cssText });
    const reduce = { media: {}, conditionText: "(prefers-reduced-motion: reduce)" };
    const rules = [
      { selectorText: ":root", style: decl("--fast: 100ms;") },
      { ...reduce, cssRules: [{ selectorText: ":root", style: decl("--fast: 0ms;") }] },
      { name: "utilities", cssRules: [{ selectorText: ".still", style: decl(""), cssRules: [{ ...reduce, cssRules: [{ style: decl("animation: none;") }] }] }] },
      { media: {}, conditionText: "(hover: hover)", cssRules: [{ selectorText: ".row", style: decl("color: red;") }] },
    ];
    expect(reducedMotionRules(rules)).toEqual([":root { --fast: 0ms; }", "@layer utilities { .still { animation: none; } }"]);
  });

  it("puts them on the page while it is on", () => {
    const style = document.createElement("style");
    style.textContent = "@media (prefers-reduced-motion: reduce) { .turning { animation: none; } }";
    document.head.appendChild(style);
    expect(setReducedMotion(true)).toBe(1);
    expect(document.getElementById(REDUCED_MOTION_STYLE_ID)?.textContent).toContain(".turning");
    setReducedMotion(false);
    expect(document.getElementById(REDUCED_MOTION_STYLE_ID)?.textContent).toBe("");
    style.remove();
  });
});
