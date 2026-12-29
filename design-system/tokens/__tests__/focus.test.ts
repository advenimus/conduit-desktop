import { describe, expect, it } from "vitest";
import { pageFocusRules } from "../../test/focusRing";

describe("focus ring offsets", () => {
  it("reads both focus rules from base.css", () => {
    expect(pageFocusRules().map((r) => r.offset)).toEqual(["-2px", "1px", ""]);
  });

  it("menu items and list options show focus as the neutral fill, never the accent ring", () => {
    const fill = pageFocusRules().find((r) => r.outline === "none");
    expect(fill?.selectors).toEqual(['[role^="menuitem"]', '[role="option"]']);
  });
});
