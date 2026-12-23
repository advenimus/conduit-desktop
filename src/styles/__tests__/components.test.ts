// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import type { Root, Rule } from "postcss";
import { compileIndexCss, readRepoFile } from "./cssTokens";

let root: Root;

beforeAll(async () => {
  root = await compileIndexCss();
}, 60_000);

/** Every declaration of the compiled rules whose selector list contains `selector` exactly. */
function declsOf(selector: string): Record<string, string> {
  const decls: Record<string, string> = {};
  root.walkRules((rule: Rule) => {
    if (!rule.selectors.map((s) => s.trim()).includes(selector)) return;
    rule.walkDecls((d) => {
      decls[d.prop] = d.value;
    });
  });
  return decls;
}

describe("pane tab bars (spec 3.4)", () => {
  const tabs = readRepoFile("src", "styles", "components", "tabs.css");

  it("the strip is 38px on the strip color, ruled off below, and never shows a scrollbar", () => {
    expect(declsOf(".cv-tabstrip")).toMatchObject({
      height: "var(--c-tabstrip-h)",
      overflow: "hidden",
      background: "var(--c-tabstrip)",
      "box-shadow": "inset 0 -1px 0 var(--c-divider)",
    });
    expect(declsOf(".cv-tabs")).toMatchObject({ "align-items": "center", "overflow-x": "auto", "scrollbar-width": "none" });
  });

  it("tabs shrink to fit down to the 78px floor, the label giving way first", () => {
    expect(declsOf(".cv-tab")).toMatchObject({ flex: "0 1 auto", "min-width": "var(--c-tab-min-w)", height: "var(--c-tab-h)", padding: "0 4px 0 10px", gap: "6px" });
    expect(declsOf(".cv-tab > *")).toMatchObject({ flex: "none" });
    expect(declsOf(".cv-tab > .cv-tab-label")).toMatchObject({ flex: "0 1 auto", "min-width": "0", "max-width": "140px" });
  });

  it("the active tab is a neutral raised surface with a hairline and ink text, no accent (design system v2: selection is neutral)", () => {
    expect(tabs).not.toContain("aria-selected");
    expect(declsOf(".cv-tab-fill")).toMatchObject({ "border-radius": "var(--c-radius-md)" });
    expect(declsOf(".cv-tab[data-active]")).toMatchObject({ color: "var(--c-tab-fg-active)" });
    expect(declsOf(".cv-tab[data-active] > .cv-tab-fill")).toMatchObject({
      background: "var(--c-overlay)",
      "border-color": "var(--c-card-border)",
    });
  });

  it("close buttons stay visible on every tab (D-3): colored, never hidden", () => {
    expect(declsOf(".cv-tab .cv-tab-close")).toEqual({ color: "var(--c-tab-fg)" });
    expect(declsOf(".cv-tab[data-active] .cv-tab-close")).toEqual({ color: "var(--c-tab-fg-active)" });
    expect(declsOf(".cv-tab:hover .cv-tab-close")).toEqual({ color: "var(--c-tab-fg-active)" });
    // The one exception: a tab mostly hidden past the row's start (below).
    expect(tabs.replace(/\.cv-tab\[data-cv-tab-peek\] \.cv-tab-close \{ visibility: hidden; \}/, "")).not.toMatch(/opacity:\s*0\b|visibility:\s*hidden|display:\s*none/);
  });

  it("drops the card and editor action rules", () => {
    expect(tabs).not.toMatch(/cv-editor-actions|cv-tab-actions|data-state/);
  });
});

describe("the turning spinner", () => {
  it("turns in 30 steps a second, not once for every frame of the screen, and stands still for reduced motion", () => {
    expect(declsOf(".animate-spin")).toEqual({ animation: "var(--animate-spin)" });
    expect(declsOf(":root")["--animate-spin"] ?? declsOf(":host")["--animate-spin"]).toBe("spin 1s steps(30) infinite");
    const turns: string[] = [];
    root.walkAtRules("keyframes", (frames) => void (frames.params === "spin" && turns.push(frames.toString().replace(/\s+/g, " "))));
    expect(turns).toEqual(["@keyframes spin { to { transform: rotate(360deg); } }"]);
    expect(root.toString()).toMatch(/\.motion-reduce\\:animate-none\s*\{\s*@media \(prefers-reduced-motion: reduce\)\s*\{\s*animation: none/);
  });
});

describe("resize handles (spec 3.5 to 3.7)", () => {
  const sash = readRepoFile("src", "styles", "components", "sash.css");

  it("keeps the pane splits in the flow, with no grip and no density rules", () => {
    expect(declsOf(".cv-split-sash")).toMatchObject({ position: "relative", flex: "none" });
    expect(sash).not.toMatch(/data-density|sash-grip|box-shadow/);
  });

  it("lights up in the accent after the hover delay, at once while dragging", () => {
    expect(declsOf(".cv-split-sash:hover::after")).toEqual({ opacity: "1", "transition-delay": "var(--c-sash-delay)" });
    expect(declsOf(".cv-split-sash[data-dragging]::after")).toEqual({ opacity: "1", "transition-delay": "0s" });
    expect(declsOf(".cv-sash-handle:hover > .cv-sash-line")).toEqual({ opacity: "1", "transition-delay": "var(--c-sash-delay)" });
    expect(declsOf(".cv-sash-line")).toMatchObject({ width: "4px" });
  });
});

describe("the app shell is exactly the window", () => {
  it("never scrolls or rubber-bands as a whole, and a box that outgrows it is cut off", () => {
    expect(declsOf("html:has([data-cv-app-shell])")).toMatchObject({ overflow: "hidden", "overscroll-behavior": "none" });
    expect(declsOf("html:has([data-cv-app-shell]) body")).toMatchObject({ overflow: "hidden", "overscroll-behavior": "none" });
    expect(declsOf("[data-cv-app-shell]")).toMatchObject({ overflow: "clip" });
  });
});

describe("unified title bar (macOS)", () => {
  const css = readRepoFile("src", "styles", "components", "titlebar.css");

  it("the bars move the window and their controls stay clickable", () => {
    expect(css).toMatch(/\[data-titlebar="inset"\] :is\(\[data-cv-titlebar\], \[data-cv-top-banner\]\) \{ -webkit-app-region: drag; app-region: drag; \}/);
    expect(css).toMatch(/:is\(button, a, input, select, textarea, \[role="button"\], \[role="menu"\], \[draggable="true"\], \.cv-tab\) \{ -webkit-app-region: no-drag;/);
  });

  it("drag regions step aside under dialogs and tab drags", () => {
    expect(css).toMatch(
      /:root\[data-titlebar="inset"\]:is\(\[data-cv-dialog-open\], \[data-cv-tab-dragging\]\)\s+:is\(\[data-cv-titlebar\], \[data-cv-top-banner\]\) \{\s+-webkit-app-region: no-drag;/,
    );
    expect(css).not.toContain("data-docked");
  });

  it("no rule searches the page for an open dialog, which would restyle all of it on every change", () => {
    const searching: string[] = [];
    root.walkRules(/:has\([^)]*dialog/, (rule) => void searching.push(rule.selector));
    expect(searching).toEqual([]);
  });

  it("no rule that follows a mark on the page root ends in any element, which would restyle all of it on every change", () => {
    const any: string[] = [];
    root.walkRules(/:root\[|\[data-titlebar/, (rule) => void (/(^|[\s>+~(,])\*/.test(rule.selector) && any.push(rule.selector)));
    expect(any).toEqual([]);
  });

  it("the leftmost side pane's header makes room for the window buttons", () => {
    expect(css).toContain('[data-titlebar="inset"] [data-cv-pane-header][data-cv-window-lead] { padding-left: max(4px, var(--cv-window-lead)); }');
  });

  it("a side pane's resize handle still drags over the title bar: it comes after the header in the page", () => {
    expect(css).toContain('[data-titlebar="inset"] [data-cv-pane-resize] { -webkit-app-region: no-drag; app-region: no-drag; }');
    for (const pane of ["VaultPane.tsx", "SideRail.tsx"]) {
      const source = readRepoFile("src", "components", "layout", "shell", pane);
      expect(source.indexOf("<PaneResizeHandle")).toBeGreaterThan(source.lastIndexOf("vaults}"));
    }
  });

  it("paints every side pane header as the top bar", () => {
    expect(css).toContain("[data-cv-pane-header] { background-color: var(--c-tabstrip);");
  });

  it("every bar along the top keeps a gap at its end for moving the window", () => {
    expect(css).toContain('[data-titlebar="inset"] .cv-tabstrip[data-cv-titlebar] .cv-tabs { padding-right: 28px; }');
  });

  it("keeps room for the window buttons, none in full screen, and none below a banner row", () => {
    expect(css).toContain(':root[data-titlebar="inset"] { --cv-window-controls-w: 86px;');
    expect(css).toContain(':root[data-titlebar="inset"][data-fullscreen] { --cv-window-controls-w: 0px; }');
    expect(css).toContain(':root[data-titlebar="inset"]:has([data-cv-top-banner]) { --cv-window-lead: 0px; }');
  });

  it("matches the 38px bar the window buttons are centered in", () => {
    expect(readRepoFile("electron", "window-title-bar.ts")).toContain("{ x: 14, y: 12 }");
    expect(readRepoFile("src", "styles", "tokens.css")).toContain("--c-tabstrip-h: 38px;");
  });
});

describe("the chat title reveal", () => {
  it("brings the words in by opacity alone, inline, so the line cuts to its ellipsis as the settled title does", () => {
    expect(declsOf(".animate-title-in")).not.toHaveProperty("display");
    const moved = new Set<string>();
    root.walkAtRules("keyframes", (rule) => {
      if (rule.params !== "cv-title-in") return;
      rule.walkDecls((d) => void moved.add(d.prop));
    });
    expect([...moved]).toEqual(["opacity"]);
  });

  it("uncovers the line left to right with a soft edge, so a cut title's ellipsis comes with the last words", () => {
    expect(declsOf(".animate-title-wipe")).toMatchObject({
      "mask-image": "linear-gradient(to right, #000 33.33%, transparent 66.67%)",
      "mask-size": "300% 100%",
      "mask-repeat": "no-repeat",
    });
  });
});

describe("a tab mostly hidden past the row's start", () => {
  it("is no target, hides its close button and shows its surface faintly under the fade", () => {
    expect(declsOf(".cv-tab[data-cv-tab-peek]")).toEqual({ "pointer-events": "none" });
    expect(declsOf(".cv-tab[data-cv-tab-peek] .cv-tab-close")).toEqual({ visibility: "hidden" });
    expect(declsOf(".cv-tab[data-cv-tab-peek] > .cv-tab-fill")).toEqual({ background: "var(--c-tab-hover-bg)" });
  });
});
