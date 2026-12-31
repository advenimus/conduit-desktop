import { Terminal, type ITerminalOptions } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { readTerminalPicture, type PictureLine } from "../terminalPicture";

const THEME = { background: "#101010", foreground: "#eeeeee", red: "#aa0000", green: "#00aa00", brightGreen: "#00ff00", brightBlack: "#555555" };
let terminal: Terminal;

async function print(text: string, options: ITerminalOptions = {}): Promise<Terminal> {
  terminal = new Terminal({ cols: 40, rows: 6, theme: THEME, convertEol: true, ...options });
  await new Promise<void>((done) => terminal.write(text, done));
  return terminal;
}

const words = (lines: readonly PictureLine[]) => lines.map((line) => line.map((run) => run.text).join(""));
const first = async (text: string, options?: ITerminalOptions) => readTerminalPicture(await print(text, options), 6, 40)[0];

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
});

afterEach(() => {
  terminal.dispose();
  vi.unstubAllGlobals();
});

describe("the lines of a terminal's picture", () => {
  it("are all it shows when they fit, with the empty ones between them and none after the last", async () => {
    expect(words(readTerminalPicture(await print("one\n\nthree\n"), 6, 40))).toEqual(["one", "", "three"]);
  });

  it("are the newest when more was printed than fits", async () => {
    const lines = Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n");
    expect(words(readTerminalPicture(await print(lines), 4, 40))).toEqual(["line 17", "line 18", "line 19", "line 20"]);
    expect(words(readTerminalPicture(terminal, 50, 40))).toEqual(["line 15", "line 16", "line 17", "line 18", "line 19", "line 20"]);
  });

  it("are the newest also while a person has scrolled up", async () => {
    await print(Array.from({ length: 20 }, (_, i) => `line ${i + 1}`).join("\n"));
    terminal.scrollToTop();
    expect(words(readTerminalPicture(terminal, 1, 40))).toEqual(["line 20"]);
  });

  it("are cut to the columns that fit", async () => {
    expect(words(readTerminalPicture(await print("abcdefghij"), 6, 4))).toEqual(["abcd"]);
  });

  it("are none for an empty terminal", async () => {
    expect(readTerminalPicture(await print(""), 6, 40)).toEqual([]);
  });

  it("keep a wide letter whole and count it once", async () => {
    expect(words(readTerminalPicture(await print("名 a"), 6, 40))).toEqual(["名 a"]);
  });
});

describe("the colors of a terminal's picture", () => {
  it("leave plain text to the terminal's own color, as one run", async () => {
    expect(await first("plain text")).toEqual([{ text: "plain text" }]);
  });

  it("take a named color from the terminal's theme", async () => {
    expect(await first("a \x1b[31mred\x1b[0m b")).toEqual([{ text: "a " }, { text: "red", color: THEME.red }, { text: " b" }]);
    expect(await first("\x1b[90mgray")).toEqual([{ text: "gray", color: THEME.brightBlack }]);
  });

  it("make bold text bright, as the terminal does, unless that is off", async () => {
    expect(await first("\x1b[1;32mok")).toEqual([{ text: "ok", color: THEME.brightGreen, bold: true }]);
    terminal.dispose();
    expect(await first("\x1b[1;32mok", { drawBoldTextInBrightColors: false })).toEqual([{ text: "ok", color: THEME.green, bold: true }]);
  });

  it("know the other numbered colors and full colors", async () => {
    expect(await first("\x1b[38;5;208mo\x1b[38;5;244mg\x1b[38;2;1;2;3mt")).toEqual([
      { text: "o", color: "rgb(255, 135, 0)" },
      { text: "g", color: "rgb(128, 128, 128)" },
      { text: "t", color: "rgb(1, 2, 3)" },
    ]);
  });

  it("keep a color behind the text, also behind spaces at the end", async () => {
    expect(await first("\x1b[41m x  ")).toEqual([{ text: " x  ", background: THEME.red }]);
  });

  it("swap for inverse text, with the terminal's own colors where the text has none", async () => {
    expect(await first("\x1b[7mbar")).toEqual([{ text: "bar", color: THEME.background, background: THEME.foreground }]);
    terminal.dispose();
    expect(await first("\x1b[31;7mbar")).toEqual([{ text: "bar", color: THEME.background, background: THEME.red }]);
  });

  it("tell dim, italic and underlined text, and never draw hidden text", async () => {
    expect(await first("\x1b[2md\x1b[0;3mi\x1b[0;4mu\x1b[0;8mhidden\x1b[0m.")).toEqual([
      { text: "d", dim: true }, { text: "i", italic: true }, { text: "u", underline: true }, { text: "      ." },
    ]);
  });
});
