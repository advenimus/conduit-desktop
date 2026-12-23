import { FitAddon } from "@xterm/addon-fit";
import { Terminal } from "@xterm/xterm";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { createXtermDisplay } from "../xtermDisplay";

// jsdom has no WebGL: this stand-in draws on a canvas of its own, as the addon does.
const webgl = vi.hoisted(() => ({
  fails: false,
  addons: [] as Array<{ disposed: boolean; lost: number; report: () => void }>,
}));

/** A canvas's getContext, whose WebGL2 context can be lost through its extension. */
const contextOf = vi.hoisted(() => (lose: () => void) => {
  const context = { getExtension: (name: string) => (name === "WEBGL_lose_context" ? { loseContext: lose } : null) };
  return ((kind: string) => (kind === "webgl2" ? context : null)) as unknown as HTMLCanvasElement["getContext"];
});

vi.mock("@xterm/addon-webgl", () => ({
  WebglAddon: class {
    disposed = false;
    lost = 0;
    report = () => {};
    constructor() {
      webgl.addons.push(this);
    }
    activate(terminal: Terminal) {
      if (webgl.fails) throw new Error("WebGL2 not supported");
      const canvas = terminal.element!.appendChild(document.createElement("canvas"));
      canvas.getContext = contextOf(() => {
        this.lost += 1;
      });
    }
    onContextLoss(listener: () => void) {
      this.report = listener;
      return { dispose: () => {} };
    }
    dispose() {
      this.disposed = true;
    }
  },
}));

let box: HTMLElement;

beforeEach(() => {
  webgl.fails = false;
  webgl.addons.length = 0;
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
  box = document.body.appendChild(document.createElement("div"));
});

afterEach(() => {
  box.remove();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function terminalInBox() {
  const shown = vi.spyOn(box, "getClientRects").mockReturnValue({ length: 1 } as DOMRectList);
  const terminal = new Terminal({ rows: 5 });
  const display = createXtermDisplay(terminal, new FitAddon(), box);
  const show = (on: boolean) => {
    shown.mockReturnValue({ length: on ? 1 : 0 } as DOMRectList);
    display.showOrHide();
  };
  return { terminal, display, show };
}

describe("a terminal drawn with WebGL", () => {
  it("gives its context back to the browser when it is closed", () => {
    const { terminal, display } = terminalInBox();
    display.refresh();
    display.dispose();
    expect(webgl.addons[0]).toMatchObject({ disposed: true, lost: 1 });
    terminal.dispose();
  });

  it("leaves the context of a canvas it did not add", () => {
    const { terminal, display, show } = terminalInBox();
    webgl.fails = true;
    display.refresh();
    const other = vi.fn();
    const canvas = terminal.element!.appendChild(document.createElement("canvas"));
    canvas.getContext = contextOf(other);
    webgl.fails = false;
    show(false);
    show(true);
    display.dispose();
    expect(webgl.addons[1].lost).toBe(1);
    expect(other).not.toHaveBeenCalled();
    terminal.dispose();
  });

  it("disposes a renderer that could not start", () => {
    const { terminal, display } = terminalInBox();
    webgl.fails = true;
    display.refresh();
    expect(webgl.addons[0].disposed).toBe(true);
    display.dispose();
    terminal.dispose();
  });

  it("is told when the browser takes the context away", () => {
    const { terminal, display } = terminalInBox();
    display.refresh();
    webgl.addons[0].report();
    expect(webgl.addons[0].disposed).toBe(true);
    display.dispose();
    terminal.dispose();
  });

  it("is fitted to its box", () => {
    const fit = vi.spyOn(FitAddon.prototype, "fit").mockImplementation(() => {});
    const { terminal, display } = terminalInBox();
    display.refresh();
    expect(fit).toHaveBeenCalled();
    display.dispose();
    terminal.dispose();
  });

  it("shows the colors the program set before the terminal was on screen", async () => {
    const { terminal, display } = terminalInBox();
    await new Promise<void>((done) => terminal.write("\x1b]11;#102030\x07", done));
    display.refresh();
    await vi.waitFor(() => expect(terminal.element!.querySelector<HTMLElement>(".xterm-scrollable-element")?.style.backgroundColor).toBe("rgb(16, 32, 48)"));
    display.dispose();
    terminal.dispose();
  });
});
