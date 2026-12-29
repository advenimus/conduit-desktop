import fs from "node:fs";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  BUILT_IN_TERMINAL_FONT,
  MAX_FONT_FAMILY_LENGTH,
  TERMINAL_FONT_FALLBACK,
  buildTerminalFontStack,
  isFontInstalled,
  listInstalledFontFamilies,
  loadTerminalFont,
  sanitizeFontFamily,
} from "../terminalFont";
import { HARDCODED_TERMINAL_DEFAULTS } from "../../types/entry";
import * as mainMirror from "../../../electron/services/terminal-font";

const UNSAFE_NAMES = [
  'Maple"Mono',
  "Maple'Mono",
  "Maple`Mono",
  "Maple, Arial",
  "Maple; color: red",
  "Maple{}",
  "Maple\\Mono",
  "Maple<Mono>",
  "Maple\nMono",
  "Maple\u0000Mono",
  "Maple\u007fMono",
  "x".repeat(MAX_FONT_FAMILY_LENGTH + 1),
];

describe("sanitizeFontFamily", () => {
  it("keeps a plain installed font name and trims it", () => {
    expect(sanitizeFontFamily("  Maple Mono NF  ")).toBe("Maple Mono NF");
    expect(sanitizeFontFamily("JetBrainsMono Nerd Font Mono")).toBe("JetBrainsMono Nerd Font Mono");
    expect(sanitizeFontFamily("x".repeat(MAX_FONT_FAMILY_LENGTH))).toHaveLength(MAX_FONT_FAMILY_LENGTH);
  });

  it("treats empty and non-string values as the default", () => {
    for (const raw of ["", "   ", undefined, null, 42, {}]) expect(sanitizeFontFamily(raw)).toBe("");
  });

  it.each(UNSAFE_NAMES)("rejects a name that could break out of the CSS font list: %j", (raw) => {
    expect(sanitizeFontFamily(raw)).toBe("");
  });
});

describe("buildTerminalFontStack", () => {
  it("puts the chosen font first and keeps the built-in fonts after it", () => {
    expect(buildTerminalFontStack("Maple Mono NF")).toBe(`"Maple Mono NF", ${TERMINAL_FONT_FALLBACK}`);
  });

  it("uses only the built-in fonts when nothing (or something unsafe) is set", () => {
    expect(buildTerminalFontStack("")).toBe(TERMINAL_FONT_FALLBACK);
    expect(buildTerminalFontStack('a", b')).toBe(TERMINAL_FONT_FALLBACK);
    expect(TERMINAL_FONT_FALLBACK).toBe('"JetBrains Mono", Menlo, Monaco, Consolas, "Courier New", monospace');
  });
});

describe("main process mirror (electron/services/terminal-font.ts)", () => {
  it("has the same terminal defaults as the renderer", () => {
    expect(mainMirror.HARDCODED_TERMINAL_DEFAULTS).toEqual(HARDCODED_TERMINAL_DEFAULTS);
    expect(HARDCODED_TERMINAL_DEFAULTS.fontFamily).toBe("");
  });

  it.each([...UNSAFE_NAMES, "  Maple Mono NF ", "", undefined, 7])("sanitizes %j the same way", (raw) => {
    expect(mainMirror.sanitizeFontFamily(raw)).toBe(sanitizeFontFamily(raw));
  });
});

describe("isFontInstalled", () => {
  function fakeContext(widths: Record<string, number>) {
    let font = "";
    return {
      get font() {
        return font;
      },
      set font(value: string) {
        font = value;
      },
      measureText: () => ({ width: widths[font] ?? 100 }),
    };
  }

  it("is true when the font changes the width of the probe text", () => {
    const ctx = fakeContext({ '72px "Maple Mono NF", monospace': 120 });
    expect(isFontInstalled("Maple Mono NF", ctx)).toBe(true);
  });

  it("is false when every generic fallback measures the same", () => {
    expect(isFontInstalled("Not A Font", fakeContext({}))).toBe(false);
  });

  it("is unknown without a canvas or a usable name", () => {
    expect(isFontInstalled("Maple Mono NF", null)).toBeNull();
    expect(isFontInstalled("", fakeContext({}))).toBeNull();
  });
});

describe("listInstalledFontFamilies", () => {
  const original = (window as { queryLocalFonts?: unknown }).queryLocalFonts;
  afterEach(() => {
    (window as { queryLocalFonts?: unknown }).queryLocalFonts = original;
  });

  it("is null when the system cannot list fonts", async () => {
    delete (window as { queryLocalFonts?: unknown }).queryLocalFonts;
    expect(await listInstalledFontFamilies()).toBeNull();
  });

  it("returns each family once, sorted", async () => {
    (window as { queryLocalFonts?: unknown }).queryLocalFonts = vi.fn(async () => [
      { family: "Menlo" },
      { family: "Maple Mono NF" },
      { family: "Maple Mono NF" },
      { family: "" },
      { family: "Arial" },
    ]);
    expect(await listInstalledFontFamilies()).toEqual(["Arial", "Maple Mono NF", "Menlo"]);
  });

  it("passes a permission error on to the caller", async () => {
    const denied = new DOMException("denied", "NotAllowedError");
    (window as { queryLocalFonts?: unknown }).queryLocalFonts = vi.fn(async () => {
      throw denied;
    });
    await expect(listInstalledFontFamilies()).rejects.toBe(denied);
  });
});

describe("the font that comes with the app", () => {
  const SYSTEM_FONTS = 'Menlo, Monaco, Consolas, "Courier New", monospace';
  const original = Object.getOwnPropertyDescriptor(document, "fonts");
  let font: typeof import("../terminalFont");

  // The module remembers that the font is loaded, as the page does.
  beforeEach(async () => {
    vi.resetModules();
    font = await import("../terminalFont");
  });
  afterEach(() => {
    if (original) Object.defineProperty(document, "fonts", original);
    else delete (document as { fonts?: unknown }).fonts;
    vi.restoreAllMocks();
  });

  function stubFonts(load: (font: string) => Promise<unknown[]>) {
    const spy = vi.fn(load);
    Object.defineProperty(document, "fonts", { value: { load: spy }, configurable: true });
    return spy;
  }

  it("has a file for each style a terminal draws, so bold is never a thickened regular", async () => {
    const css = fs.readFileSync(path.resolve(__dirname, "../../../design-system/fonts/fonts.css"), "utf8");
    const faces = [...css.matchAll(/@font-face\s*\{([^}]*)\}/g)].map(([, body]) => body).filter((body) => body.includes(`"${BUILT_IN_TERMINAL_FONT}"`));
    const has = (weight: number, style: string) => faces.some((face) => face.includes(`font-weight: ${weight};`) && face.includes(`font-style: ${style};`));
    for (const weight of [400, 700]) for (const style of ["normal", "italic"]) expect(has(weight, style), `${weight} ${style}`).toBe(true);
  });

  it("loads regular, bold, italic and bold italic once, however many terminals ask", async () => {
    const load = stubFonts(async () => [{}]);
    await Promise.all([font.loadBuiltInTerminalFont(), font.loadBuiltInTerminalFont()]);
    await font.loadBuiltInTerminalFont();
    expect(load.mock.calls.map(([asked]) => asked)).toEqual(['14px "JetBrains Mono"', 'bold 14px "JetBrains Mono"', 'italic 14px "JetBrains Mono"', 'italic bold 14px "JetBrains Mono"']);
  });

  it("stays out of the font list until every style is there", async () => {
    let arrive = () => {};
    const bold = new Promise<unknown[]>((resolve) => (arrive = () => resolve([{}])));
    stubFonts((asked) => (asked.startsWith("bold") ? bold : Promise.resolve([{}])));
    const loading = font.loadBuiltInTerminalFont();
    await Promise.resolve();
    expect(font.buildTerminalFontStack("")).toBe(SYSTEM_FONTS);
    expect(font.buildTerminalFontStack("Maple Mono NF")).toBe(`"Maple Mono NF", ${SYSTEM_FONTS}`);
    arrive();
    await loading;
    expect(font.buildTerminalFontStack("")).toBe(TERMINAL_FONT_FALLBACK);
    expect(font.buildTerminalFontStack("Maple Mono NF")).toBe(`"Maple Mono NF", ${TERMINAL_FONT_FALLBACK}`);
  });

  it.each([
    ["the file cannot be read", async () => Promise.reject(new Error("no file"))],
    ["the page has no such font", async () => []],
  ])("keeps today's fonts and says why when %s, and tries again for the next terminal", async (_label, broken) => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    stubFonts(broken);
    await font.loadBuiltInTerminalFont();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(font.buildTerminalFontStack("")).toBe(SYSTEM_FONTS);
    stubFonts(async () => [{}]);
    await font.loadBuiltInTerminalFont();
    expect(font.buildTerminalFontStack("")).toBe(TERMINAL_FONT_FALLBACK);
  });
});

describe("loadTerminalFont", () => {
  const original = Object.getOwnPropertyDescriptor(document, "fonts");
  afterEach(() => {
    if (original) Object.defineProperty(document, "fonts", original);
    else delete (document as { fonts?: unknown }).fonts;
  });

  function stubFonts(load: (font: string) => Promise<unknown>) {
    Object.defineProperty(document, "fonts", { value: { load: vi.fn(load) }, configurable: true });
    return document.fonts.load as unknown as ReturnType<typeof vi.fn>;
  }

  it("asks the browser to load the font at the terminal size", async () => {
    const load = stubFonts(async () => []);
    await loadTerminalFont("Maple Mono NF", 14);
    expect(load).toHaveBeenCalledWith('14px "Maple Mono NF"');
  });

  it("skips the default and never throws when loading fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    const load = stubFonts(async () => {
      throw new Error("bad font");
    });
    await loadTerminalFont("", 14);
    expect(load).not.toHaveBeenCalled();
    await expect(loadTerminalFont("Maple Mono NF", 14)).resolves.toBeUndefined();
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
