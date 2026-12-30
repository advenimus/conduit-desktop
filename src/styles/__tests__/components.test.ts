// @vitest-environment node
import { beforeAll, describe, expect, it } from "vitest";
import type { Root, Rule } from "postcss";
import { compileIndexCss, readRepoFile } from "./appCss";

const MAC_WINDOW_BUTTON = 14;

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

describe("pane tab bars", () => {
  const tabs = readRepoFile("src", "styles", "components", "tabs.css");

  it("the strip is one bar high on the strip color, ruled off below, and never shows a scrollbar", () => {
    expect(declsOf(".cv-tabstrip")).toMatchObject({
      height: "var(--c-tabstrip-h)",
      overflow: "hidden",
      background: "var(--c-canvas)",
      "box-shadow": "inset 0 -1px 0 var(--c-hairline)",
    });
    expect(declsOf(".cv-tabs")).toMatchObject({ "align-items": "center", "overflow-x": "auto", "scrollbar-width": "none" });
  });

  it("every tab lies on one track that is only as wide as they are, with round ends while the row scrolls inside it", () => {
    expect(declsOf(".cv-tabs-room")).toMatchObject({ flex: "1 1 auto", "min-width": "0" });
    expect(declsOf(".cv-tabs-track")).toMatchObject({ flex: "0 1 auto", "min-width": "0", overflow: "hidden", background: "var(--c-well)", "border-radius": "var(--c-radius-lg)" });
  });

  it("tabs shrink to fit, the label giving way first, and a short name takes only what it needs", () => {
    expect(declsOf(".cv-tab")).toMatchObject({ flex: "0 1 auto", "min-width": "calc-size(max-content, min(size, var(--c-tab-min-w) + var(--cv-tab-room, 0px)))", height: "var(--c-tab-h)", padding: "0 2px 0 8px", gap: "6px", font: "var(--c-weight-medium) var(--c-text-body)/var(--c-text-body-lh) var(--c-font-ui)" });
    expect(declsOf(".cv-tab > *")).toMatchObject({ flex: "none" });
    expect(declsOf(".cv-tab > .cv-tab-label")).toMatchObject({ flex: "0 1 auto", "min-width": "0", "max-width": "140px" });
    expect(declsOf(".cv-tab[data-cv-renaming]")).toEqual({ flex: "none" });
  });

  it("the word of a failed tab takes no room and is for screen readers alone, until its row says the words show", () => {
    const hidden = declsOf(".cv-tab > .cv-tab-failed");
    expect(hidden).toMatchObject({ position: "absolute", width: "1px", "clip-path": "inset(50%)", color: "var(--c-danger)" });
    expect(Object.values(hidden)).not.toContain("none");
    expect(declsOf(".cv-tabs[data-cv-failed-words] > .cv-tab > .cv-tab-failed")).toMatchObject({ position: "relative", width: "auto", "clip-path": "none" });
    // Where the words show is measured (useTabRow.ts), so no rule of the tabs guesses at their width.
    expect(tabs).not.toMatch(/@container|container-type|42px|data-cv-failed\]/);
  });

  it("the open tab is a plate with a solid line and ink text, as the chosen part of a SegmentedControl", () => {
    expect(tabs).not.toContain("aria-selected");
    expect(declsOf(".cv-tab-fill")).toMatchObject({ "border-radius": "var(--c-radius-chip)" });
    expect(declsOf(".cv-tab[data-active]")).toMatchObject({ color: "var(--c-tab-fg-active)" });
    expect(declsOf(".cv-tab[data-active] > .cv-tab-fill")).toMatchObject({
      background: "var(--c-btn-secondary-bg)",
      "border-color": "var(--c-btn-secondary-border)",
      "box-shadow": "var(--c-shadow-raised)",
    });
  });

  it("the plate slides by moving and scaling alone, in the time and curve of the tokens", () => {
    expect(declsOf(".cv-tab[data-cv-tab-slide] > .cv-tab-fill").animation).toBe("cv-tab-slide var(--c-motion-slide) var(--c-ease-out)");
    const moved: string[] = [];
    root.walkAtRules("keyframes", (rule) => void (rule.params === "cv-tab-slide" && rule.walkDecls((d) => void moved.push(d.prop))));
    expect(moved).toEqual(["transform"]);
  });

  it("only the pane in front has the track and the plate; in the others the open tab lies flat", () => {
    expect(declsOf(".cv-tabstrip[data-cv-pane-behind] .cv-tabs-track")).toEqual({ background: "transparent" });
    expect(declsOf(".cv-tabstrip[data-cv-pane-behind] .cv-tab[data-active] > .cv-tab-fill")).toMatchObject({ background: "var(--c-well)", "box-shadow": "none" });
  });

  it("close buttons stay visible on every tab: colored, never hidden", () => {
    expect(declsOf(".cv-tab .cv-tab-close")).toEqual({ color: "var(--c-tab-fg)" });
    expect(declsOf(".cv-tab[data-active] .cv-tab-close")).toEqual({ color: "var(--c-tab-fg-active)" });
    expect(declsOf(".cv-tab:hover .cv-tab-close")).toEqual({ color: "var(--c-tab-fg-active)" });
    // The one exception: a tab mostly hidden past the row's start (below).
    expect(tabs.replace(/\.cv-tab\[data-cv-tab-peek\] :is\(\.cv-tab-label, \.cv-tab-close\) \{ visibility: hidden; \}|\.cv-tabs-track\[data-empty\] \{ visibility: hidden; \}/g, "")).not.toMatch(/opacity:\s*0\b|visibility:\s*hidden|display:\s*none/);
  });

  it("drops the card and editor action rules", () => {
    expect(tabs).not.toMatch(/cv-editor-actions|cv-tab-actions|data-state/);
  });
});

describe("an agent's words in a chat", () => {
  it("shows code in a line on a quiet well, in the app's ink and without backticks", () => {
    expect(declsOf(".cv-prose :not(pre) > code")).toMatchObject({ "background-color": "var(--c-well)", color: "var(--c-ink)", "font-weight": "var(--c-weight-regular)", "border-radius": "var(--c-radius-sm)" });
    expect(readRepoFile("src", "styles", "components", "prose.css")).not.toMatch(/::before|::after|content:/);
  });

  it("draws a table's lines in the hairline color", () => {
    expect(declsOf(".cv-prose :is(thead, tbody tr:not(:last-child))")).toEqual({ "border-bottom": "1px solid var(--c-hairline)" });
  });

  it("keeps headings to the two small steps and quiets the strong words of thinking", () => {
    expect(declsOf(".cv-prose :is(h1, h2)")).toMatchObject({ "font-size": "var(--c-text-heading)" });
    expect(declsOf(".cv-prose :is(h3, h4)")).toMatchObject({ "font-size": "var(--c-text-body)" });
    expect(declsOf(".cv-prose[data-quiet] strong")).toEqual({ color: "var(--c-ink-secondary)" });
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

describe("resize handles", () => {
  const sash = readRepoFile("src", "styles", "components", "sash.css");

  it("runs the top bar and its bottom line on through a split between two panes side by side", () => {
    const paint = declsOf(".cv-split-sash").background;
    expect(paint).toContain("linear-gradient(var(--c-canvas), var(--c-canvas)) top / 100% var(--c-tabstrip-h) no-repeat");
    expect(paint).toContain("0 calc(var(--c-tabstrip-h) - 1px) / 100% 1px no-repeat");
  });

  it("draws the line between stacked panes right on the lower one's strip, and lights it up there", () => {
    expect(declsOf('.cv-split-sash[data-orientation="horizontal"]').background).toContain("linear-gradient(var(--c-hairline), var(--c-hairline)) bottom / 100% 1px no-repeat");
    expect(declsOf('.cv-split-sash[data-orientation="horizontal"]::after').inset).toBe("2px 0 0");
  });

  it("keeps the pane splits in the flow, with no grip and no density rules", () => {
    expect(declsOf(".cv-split-sash")).toMatchObject({ position: "relative", flex: "none" });
    expect(sash).not.toMatch(/data-density|sash-grip|box-shadow/);
  });

  it("lights up in the accent after the hover delay, at once while dragging", () => {
    expect(declsOf(".cv-split-sash:hover::after")).toEqual({ opacity: "1", "transition-delay": "var(--c-sash-delay)" });
    expect(declsOf(".cv-split-sash[data-dragging]::after")).toEqual({ opacity: "1", "transition-delay": "0s" });
    expect(declsOf(".cv-split-sash:focus-visible::after")).toEqual({ opacity: "1", "transition-delay": "0s" });
    expect(declsOf(".cv-split-sash:focus-visible")).toEqual({ "outline-color": "transparent" });
    expect(declsOf(".cv-sash-handle:hover > .cv-sash-line")).toEqual({ opacity: "1", "transition-delay": "var(--c-sash-delay)" });
    expect(declsOf(".cv-sash-line")).toMatchObject({ inset: "0 3px" });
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
    expect(css).toContain("[data-cv-pane-header] { background-color: var(--c-canvas); box-shadow: inset 0 -1px 0 var(--c-hairline);");
  });

  it("every bar along the top keeps a gap at its end for moving the window", () => {
    expect(css).toContain('[data-titlebar="inset"] .cv-tabstrip[data-cv-titlebar] .cv-tabs-room { padding-right: 28px; }');
  });

  it("keeps room for the window buttons, none in full screen, and none below a banner row", () => {
    expect(css).toContain(':root[data-titlebar="inset"] { --cv-window-controls-w: 90px;');
    expect(css).toContain(':root[data-titlebar="inset"][data-fullscreen] { --cv-window-controls-w: 0px; }');
    expect(css).toContain(':root[data-titlebar="inset"]:has([data-cv-top-banner]) { --cv-window-lead: 0px; }');
  });

  it("centers a banner in the window, not in the room the window buttons leave", () => {
    expect(css).toContain('[data-cv-top-banner="center"]:first-child { padding-right: max(12px, var(--cv-window-controls-w)); }');
  });

  it("matches the bar the window buttons are centered in", () => {
    const bar = Number(/--c-tabstrip-h: (\d+)px;/.exec(readRepoFile("design-system", "tokens", "app.css"))?.[1]);
    const top = Number(/\{ x: \d+, y: (\d+) \}/.exec(readRepoFile("electron", "window-title-bar.ts"))?.[1]);
    expect(top).toBe((bar - MAC_WINDOW_BUTTON) / 2);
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
  const tabs = readRepoFile("src", "styles", "components", "tabs.css");

  it("shows three dots for its name and its close, also for Home and the chat, and a click reaches it", () => {
    expect(declsOf(".cv-tab[data-cv-tab-peek]")).toEqual({});
    expect(declsOf(".cv-tab[data-cv-tab-peek] :is(.cv-tab-label, .cv-tab-close)")).toEqual({ visibility: "hidden" });
    expect(declsOf(".cv-tab[data-cv-tab-peek]::after")).toMatchObject({ content: '"..." / ""', right: "8px" });
    expect(tabs).not.toMatch(/data-cv-tab-peek\]:not/);
  });
});

describe("a contrast theme", () => {
  it.each([["the app", ["src", "styles", "components", "tabs.css"]], ["the catalogue", ["design-system", "catalogue", "catalogue.css"]]])(
    "tells the open tab from the others in %s, though it makes every clear line solid",
    (_, file) => {
      const contrast = readRepoFile(...file).split("@media (forced-colors: active)")[1];
      expect(contrast).toContain(".cv-tab-fill { border-color: Canvas; }");
      expect(contrast).toContain(".cv-tab[data-active] > .cv-tab-fill { border: 2px solid Highlight; }");
    },
  );
});
