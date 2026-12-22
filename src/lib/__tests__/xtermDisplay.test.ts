import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { createXtermDisplay } from "../xtermDisplay";

let box: HTMLElement;

beforeEach(() => {
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  // jsdom has no WebGL, so the terminal is drawn with xterm's plain renderer.
  vi.spyOn(console, "warn").mockImplementation(() => {});
  // Nor has it letters: 32 of them, 8 px wide and 16 px high, are what xterm measures. It scrolls by their height.
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(32 * 8);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(16);
  box = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  box.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const firstRow = () => box.querySelector(".xterm-rows")?.firstElementChild?.textContent;
const written = (terminal: Terminal, text: string) => new Promise<void>((done) => terminal.write(text, done));

it("brings a hidden terminal back at the line the user had scrolled to, with their selection, ready for typing", async () => {
  const shown = vi.spyOn(box, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  const terminal = new Terminal({ rows: 5, convertEol: true });
  const display = createXtermDisplay(terminal, new FitAddon(), box);
  const typed = vi.fn();
  terminal.onData(typed);
  display.refresh();
  await written(terminal, Array.from({ length: 50 }, (_, i) => `row ${i}`).join("\n"));
  terminal.scrollToLine(20);
  terminal.select(0, 22, 6);
  await vi.waitFor(() => expect(firstRow()).toBe("row 20"));

  shown.mockReturnValue({ length: 0 } as DOMRectList);
  display.showOrHide();
  expect(box.childElementCount).toBe(0);
  await written(terminal, "\nsaid while hidden");
  shown.mockReturnValue({ length: 1 } as DOMRectList);
  display.showOrHide();

  await vi.waitFor(() => expect(firstRow()).toBe("row 20"));
  expect(terminal.buffer.active.viewportY).toBe(20);
  expect(terminal.getSelection()).toBe("row 22");
  terminal.focus();
  expect(box.contains(document.activeElement)).toBe(true);
  document.activeElement!.dispatchEvent(new KeyboardEvent("keydown", { key: "Enter", keyCode: 13, bubbles: true }));
  expect(typed).toHaveBeenCalledWith("\r");
  display.dispose();
  terminal.dispose();
});

it("sends nothing to the shell when a terminal the user only watches is scrolled, in a full-screen program too", async () => {
  vi.spyOn(box, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  const terminal = new Terminal({ rows: 5, convertEol: true });
  const display = createXtermDisplay(terminal, new FitAddon(), box);
  const sent = vi.fn();
  terminal.onData(sent);
  terminal.onBinary(sent);
  display.refresh();
  await written(terminal, Array.from({ length: 50 }, (_, i) => `row ${i}`).join("\n"));
  const wheel = () => box.querySelector(".xterm-screen")!.dispatchEvent(new WheelEvent("wheel", { deltaY: -200, bubbles: true, cancelable: true }));
  const pageUp = () => box.querySelector("textarea")!.dispatchEvent(new KeyboardEvent("keydown", { key: "PageUp", keyCode: 33, shiftKey: true, bubbles: true, cancelable: true }));

  terminal.options.disableStdin = true;
  pageUp();
  expect(terminal.buffer.active.viewportY).toBe(41);
  await written(terminal, "\x1b[?1049h\x1b[?1000h\x1b[?1006h");
  pageUp();
  wheel();
  expect(sent).not.toHaveBeenCalled();
  terminal.options.disableStdin = false;
  wheel();
  expect(sent).toHaveBeenCalled();
  display.dispose();
  terminal.dispose();
});
