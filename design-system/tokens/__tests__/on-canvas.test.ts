// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import { TokenResolver, cascade, compileDesignCss, composite, contrast, tokenRules, type TokenRule } from "../../scripts/lib/cssTokens";
import { MODES, SCHEME_IDS } from "../../scripts/lib/tokenContract";

const ON_CANVAS = ".light .on-canvas";

let rules: TokenRule[];

beforeAll(async () => {
  rules = tokenRules(await compileDesignCss());
}, 60_000);

describe("rows that lie on the canvas", () => {
  it.each(SCHEME_IDS.flatMap((scheme) => MODES.map((mode) => ({ scheme, mode }))))(
    "a row under the pointer is told apart from the canvas and from the chosen row ($scheme $mode)",
    ({ scheme, mode }) => {
      const root = cascade(rules, { scheme, mode });
      const own = mode === "light" ? rules.filter((rule) => rule.selector === ON_CANVAS).flatMap((rule) => [...rule.decls]) : [];
      const tokens = new TokenResolver(new Map([...root, ...own]));
      const canvas = tokens.color("--c-canvas");
      const hover = composite(tokens.color("--c-hover"), canvas);
      expect(contrast(hover, canvas), "from the canvas").toBeGreaterThanOrEqual(1.03);
      expect(contrast(hover, tokens.color("--c-selected")), "from the chosen row").toBeGreaterThanOrEqual(1.05);
    },
  );
});
