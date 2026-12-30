import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { act, cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import { DEFAULT_ICON_PACK, ICON_PACKS, SEMANTIC_ICON_NAMES, preloadAllIconPacks, setIconPack } from "../icons";
import { installRecordingHost, type RecordingHost } from "../test/recordingHost";
import { App } from "./App";
import { catalogueSearch, readCatalogueState } from "./catalogueState";
import { parseNotes } from "./Notes";
import { OTHER_NAMES, PAGES, bestMatch, searchPages } from "./registry";

const COMPONENTS = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "components");
const NOT_A_PART = new Set(["shared", "__tests__"]);

let host: RecordingHost;

beforeEach(() => {
  host = installRecordingHost();
});

// The first import of the lazy packs takes seconds in a loaded run.
const PRELOAD_TIMEOUT_MS = 30_000;

beforeAll(async () => {
  await preloadAllIconPacks();
}, PRELOAD_TIMEOUT_MS);

afterEach(async () => {
  cleanup();
  await act(() => setIconPack(DEFAULT_ICON_PACK));
  window.history.replaceState(null, "", "/");
});

async function open(search: string): Promise<void> {
  window.history.replaceState(null, "", `/${search}`);
  render(<App />);
  await act(async () => {});
}

const shownPart = () => document.querySelector("[data-catalogue-part]")?.getAttribute("data-catalogue-part");

describe("the address", () => {
  it("reads and writes every switch and the page", () => {
    const state = readCatalogueState("?part=Button&scheme=ocean&mode=dark&pack=hugeicons&motion=reduced&bare");
    expect(state).toEqual({ part: "Button", scheme: "ocean", mode: "dark", pack: "hugeicons", reducedMotion: true, bare: true });
    expect(readCatalogueState(catalogueSearch(state))).toEqual(state);
  });

  it("falls back for anything it does not know", () => {
    expect(readCatalogueState("?part=Nope&scheme=nope&mode=dim&pack=codicons")).toEqual({
      part: "Overview",
      scheme: "modern",
      mode: "light",
      pack: DEFAULT_ICON_PACK,
      reducedMotion: false,
      bare: false,
    });
  });
});

describe("the list of parts", () => {
  it("has a page for every part's folder, found by its file name", () => {
    const folders = fs
      .readdirSync(COMPONENTS, { withFileTypes: true })
      .filter((entry) => entry.isDirectory() && !NOT_A_PART.has(entry.name))
      .map((entry) => entry.name);
    const pages = PAGES.map((page) => page.name);
    expect(folders.filter((name) => !pages.includes(name))).toEqual([]);
    expect(new Set(pages).size).toBe(pages.length);
  });

  it("finds a part by its name, by the words in it and by its group", () => {
    const names = (query: string) => searchPages(query).map((page) => page.name);
    expect(names("listrow")).toContain("ListRow");
    expect(names("list row")).toContain("ListRow");
    expect(names("overlays")).toEqual(expect.arrayContaining(["Dialog", "Menu", "Popover"]));
    expect(names("zzz")).toEqual([]);
    expect(names(" ")).toHaveLength(PAGES.length);
  });
});

describe("other names for a part", () => {
  it("belong to parts that exist, and Enter opens the part for each", () => {
    const pages = PAGES.map((page) => page.name);
    for (const [part, others] of Object.entries(OTHER_NAMES)) {
      expect(pages, part).toContain(part);
      for (const other of others) expect(searchPages(other).map((page) => page.name), other).toContain(part);
    }
    expect(["tog", "modal", "badge", "alert", "tooltip", "dropdown"].map((query) => bestMatch(query)?.name)).toEqual(["Switch", "Dialog", "Tag", "Callout", "IconButton", "Select"]);
  });
});

describe("the catalogue", () => {
  it.each(PAGES.map((page) => page.name))("draws %s without a console error", async (name) => {
    const errors = vi.spyOn(console, "error");
    await open(`?part=${name}`);
    expect(shownPart()).toBe(name);
    expect(document.querySelectorAll("[data-example]").length).toBeGreaterThan(0);
    expect(errors).not.toHaveBeenCalled();
    expect(host.freezes()).toEqual([]);
    errors.mockRestore();
  });

  it("puts the switches on <html> and in the address", async () => {
    await open("?part=Button&scheme=forest&mode=light");
    const root = document.documentElement;
    expect(root.getAttribute("data-scheme")).toBe("forest");
    expect(root.classList.contains("light")).toBe(true);

    const toolbar = within(screen.getByRole("banner"));
    const packs = [...toolbar.getByRole("combobox", { name: "Icon pack" }).querySelectorAll("option")].map((o) => o.value);
    expect(packs).toEqual(ICON_PACKS.map((pack) => pack.id));
    fireEvent.change(toolbar.getByRole("combobox", { name: "Color scheme" }), { target: { value: "rose" } });
    fireEvent.click(toolbar.getByRole("radio", { name: "Dark" }));
    fireEvent.click(toolbar.getByRole("switch", { name: "Reduced motion" }));
    await act(async () => {});
    expect(root.getAttribute("data-scheme")).toBe("rose");
    expect(root.classList.contains("dark")).toBe(true);
    expect(readCatalogueState(window.location.search)).toMatchObject({ part: "Button", scheme: "rose", mode: "dark", reducedMotion: true });
  });

  it("opens a part from the list, and the first one found with Enter", async () => {
    await open("");
    const list = within(screen.getByRole("navigation", { name: "Parts" }));
    fireEvent.click(list.getByRole("button", { name: "Button" }));
    expect(shownPart()).toBe("Button");
    const search = screen.getByRole("textbox", { name: "Search parts" });
    fireEvent.change(search, { target: { value: "dialog" } });
    fireEvent.keyDown(search, { key: "Enter" });
    expect(shownPart()).toBe("Dialog");
    expect(window.location.search).toContain("part=Dialog");
  });

  it("brings the chosen part into view in the list, for an address that opens one far down", async () => {
    const scroll = vi.fn();
    Element.prototype.scrollIntoView = scroll;
    try {
      await open("?part=ApprovalCard");
      const chosen = within(screen.getByRole("navigation", { name: "Parts" })).getByRole("button", { name: "ApprovalCard" });
      expect(scroll.mock.contexts).toContain(chosen);
      expect(scroll).toHaveBeenCalledWith({ block: "nearest" });
    } finally {
      delete (Element.prototype as Partial<Element>).scrollIntoView;
    }
  });

  it("leaves out the notes' opening line, which stands under the title already", async () => {
    await open("?part=PasswordInput");
    const notes = document.querySelector("[data-catalogue-notes]");
    expect(notes?.firstElementChild?.tagName).toBe("H2");
    expect(notes?.textContent).toContain("When to use it");
  });

  it("shows the part alone with ?bare", async () => {
    await open("?part=ListRow&bare");
    expect(shownPart()).toBe("ListRow");
    expect(screen.queryByRole("banner")).toBeNull();
    expect(screen.queryByRole("navigation", { name: "Parts" })).toBeNull();
  });

  it.each(ICON_PACKS.map((pack) => pack.id))("?pack=%s draws every icon from that pack", async (pack) => {
    const errors = vi.spyOn(console, "error");
    await open(`?pack=${pack}&part=Icons`);
    expect(document.documentElement.getAttribute("data-cv-icon-pack")).toBe(pack);
    const cells = document.querySelectorAll("[data-catalogue-icon]");
    expect(cells).toHaveLength(SEMANTIC_ICON_NAMES.length);
    for (const cell of cells) expect(cell.querySelectorAll("svg"), cell.getAttribute("data-catalogue-icon")!).toHaveLength(1);
    expect(document.querySelectorAll("[data-catalogue-pack]")).toHaveLength(ICON_PACKS.length);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });
});

describe("the notes under a part", () => {
  it("reads headings, paragraphs, lists and code, and leaves out the part's own name", () => {
    expect(parseNotes("# Button\n\nStarts\nsomething.\n\n## When\n\n- One\n- Two,\n  still two\n\n```tsx\n<Button />\n\n<Button />\n```\n")).toEqual([
      { kind: "paragraph", text: "Starts something." },
      { kind: "heading", text: "When" },
      { kind: "list", items: ["One", "Two, still two"] },
      { kind: "code", text: "<Button />\n\n<Button />" },
    ]);
  });
});
