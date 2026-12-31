// @vitest-environment node
import { describe, expect, it } from "vitest";
import type { Root } from "postcss";
import { compileIndexCss } from "./appCss";

const HAS_ARGUMENT = /:has\((?:[^()]|\((?:[^()]|\([^()]*\))*\))*\)/g;

/** Rules whose subject is anything at all inside an element that matches :has(), as group-has-* makes them. */
function anythingInsideHas(root: Root): string[] {
  const found: string[] = [];
  root.walkRules((rule) => {
    if (/:has\(\)[^\s,)]*\s+\*/.test(rule.selector.replace(HAS_ARGUMENT, ":has()"))) found.push(rule.selector);
  });
  return found;
}

describe("what one new element restyles", () => {
  // The browser keeps one list of what any :has() can change. "Anything inside" on it makes every element that comes
  // or goes restyle the whole window, because <html> has a :has() rule of its own.
  it("no rule reaches from a :has() to anything inside it: use a sibling or a class of its own", async () => {
    expect(anythingInsideHas(await compileIndexCss())).toEqual([]);
  }, 60_000);
});
