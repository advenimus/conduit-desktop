import { FitAddon } from "@xterm/addon-fit";
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const ipc = vi.hoisted(() => ({
  invoke: vi.fn(async (_channel: string, _args?: unknown): Promise<unknown> => ({})),
  listeners: new Map<string, (event: { payload: unknown }) => void>(),
}));
vi.mock("../../../lib/electron", () => ({
  invoke: ipc.invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (event: { payload: unknown }) => void) => {
    ipc.listeners.set(channel, handler);
    return () => ipc.listeners.delete(channel);
  }),
}));

import CommandView, { commandTerminal, disposeCommandEntry } from "../CommandView";
import TerminalView, { disposeTerminalEntry, terminalPicture } from "../TerminalView";
import { useSessionStore } from "../../../stores/sessionStore";
import { screenLines } from "./screenLines";

const SESSION = "s1";
const boxWatchers = new Set<() => void>();

beforeEach(() => {
  ipc.invoke.mockClear();
  ipc.listeners.clear();
  boxWatchers.clear();
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly report: () => void) {}
    observe() { boxWatchers.add(this.report); }
    unobserve() {}
    disconnect() { boxWatchers.delete(this.report); }
  });
  vi.stubGlobal("matchMedia", () => ({ matches: false, addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
  vi.spyOn(console, "warn").mockImplementation(() => {});
  onScreen(false);
});

afterEach(() => {
  vi.useRealTimers();
  cleanup();
  disposeTerminalEntry(SESSION);
  disposeCommandEntry(SESSION);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

/** jsdom has no layout, so the test says whether the session's box takes up room. */
function onScreen(shown: boolean) {
  vi.spyOn(Element.prototype, "getClientRects").mockReturnValue({ length: shown ? 1 : 0 } as DOMRectList);
}

function boxChanged(shown: boolean) {
  onScreen(shown);
  for (const report of boxWatchers) report();
}

/** Counts the widths read in the page, each of which makes the browser lay it out again. */
function countWidthReads(): () => number {
  let reads = 0;
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockImplementation(function (this: HTMLElement) {
    if (this.isConnected) reads += 1;
    return 0;
  });
  return () => reads;
}

function terminalPrints(text: string) {
  ipc.listeners.get("terminal:data")?.({ payload: { sessionId: SESSION, data: text } });
}

const settled = () => act(async () => {});
const drawn = (container: HTMLElement) => container.querySelector(".xterm-rows")?.textContent ?? null;

describe("a terminal session that starts out of sight", () => {
  const view = (isActive: boolean, onTitleChange?: (title: string) => void) => (
    <TerminalView sessionId={SESSION} isActive={isActive} onTitleChange={onTitleChange} />
  );

  it("keeps what it prints and acts on its title, without drawing a terminal", async () => {
    const onTitleChange = vi.fn();
    const { container } = render(view(false, onTitleChange));
    await settled();
    terminalPrints("\x1b]0;deploy\x07first line\r\nlast line");
    await vi.waitFor(() => expect(screenLines(SESSION, 2)).toEqual(["first line", "last line"]));
    expect(onTitleChange).toHaveBeenCalledWith("deploy");
    expect(container.querySelector(".xterm")).toBeNull();
  });

  it("can be pictured in its colors before it was ever shown", async () => {
    expect(terminalPicture(SESSION, 2, 40)).toBeNull();
    render(view(false));
    await settled();
    terminalPrints("first line\r\n\x1b[34mlast\x1b[0m line");
    await vi.waitFor(() => expect(terminalPicture(SESSION, 2, 40)).toHaveLength(2));
    expect(terminalPicture(SESSION, 1, 40)).toEqual([[{ text: "last", color: "#2563eb" }, { text: " line" }]]);
  });

  it("answers a program that asks for the background it set, and shows it once first shown", async () => {
    const { container, rerender } = render(view(false));
    await settled();
    terminalPrints("\x1b]11;#ff8000\x07\x1b]11;?\x07");
    const typed = () => ipc.invoke.mock.calls.filter(([channel]) => channel === "terminal_write");
    await vi.waitFor(() => expect(typed()).toHaveLength(1));
    const { data } = typed()[0][1] as { data: number[] };
    expect(new TextDecoder().decode(new Uint8Array(data))).toBe("\x1b]11;rgb:ffff/8080/0000\x1b\\");
    onScreen(true);
    rerender(view(true));
    const background = () => container.querySelector<HTMLElement>(".xterm-scrollable-element")?.style.backgroundColor;
    await vi.waitFor(() => expect(background()).toBe("rgb(255, 128, 0)"));
    expect(typed()).toHaveLength(1);
  });

  it("shows everything it printed before once it is first shown", async () => {
    const { container, rerender } = render(view(false));
    await settled();
    terminalPrints("first line\r\nlast line");
    onScreen(true);
    rerender(view(true));
    await vi.waitFor(() => expect(drawn(container)).toMatch(/first line.*last line/));
  });
});

describe("a terminal session drawn without WebGL that goes out of sight", () => {
  const view = (isActive: boolean) => <TerminalView sessionId={SESSION} isActive={isActive} />;
  const boldLines = (from: number) => Array.from({ length: 60 }, (_, i) => `\x1b[1mbold ${from + i}\x1b[0m`).join("\r\n");

  it("measures nothing in the page while it prints, and shows its last line once shown again", async () => {
    onScreen(true);
    const { container } = render(view(true));
    await settled();
    await vi.waitFor(() => expect(drawn(container)).not.toBeNull());
    const widthReads = countWidthReads();
    boxChanged(false);
    terminalPrints(boldLines(0));
    await vi.waitFor(() => expect(screenLines(SESSION, 1)).toEqual(["bold 59"]));
    await new Promise((resolve) => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    expect(widthReads()).toBe(0);
    boxChanged(true);
    await vi.waitFor(() => expect(drawn(container)).toContain("bold 59"));
  });
});

/** The terminal's box, which stays in the page whatever happens to the terminal in it. */
const boxIn = (container: HTMLElement) => container.querySelector<HTMLElement>(".xterm")!.parentElement!;

/** jsdom draws no letters, so the test says how big one is and how big the box is, for a terminal to fit. */
function letters(width: number, height: number) {
  vi.spyOn(HTMLElement.prototype, "offsetWidth", "get").mockReturnValue(width * 32);
  vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockReturnValue(height);
}

describe.each([
  ["terminal session", "terminal:data", "terminal_resize", (isActive: boolean) => <TerminalView sessionId={SESSION} isActive={isActive} />],
  ["command", "command:data", null, (isActive: boolean) => <CommandView sessionId={SESSION} entryId="e1" isActive={isActive} />],
] as const)("the box of a %s", (_kind, output, resize, view) => {
  const sizesSent = () => (resize ? ipc.invoke.mock.calls.filter(([channel]) => channel === resize) : []);

  async function openShown() {
    onScreen(true);
    const { container } = render(view(true));
    await settled();
    await vi.waitFor(() => expect(drawn(container)).not.toBeNull());
    return { container, box: boxIn(container) };
  }

  it("takes the terminal out the moment it is hidden, and puts it back the moment it is shown", async () => {
    const { container, box } = await openShown();
    boxChanged(false);
    expect(box.querySelector(".xterm")).toBeNull();
    ipc.listeners.get(output)?.({ payload: { sessionId: SESSION, data: "said meanwhile" } });
    boxChanged(true);
    expect(box.querySelector(".xterm")).not.toBeNull();
    await vi.waitFor(() => expect(drawn(container)).toContain("said meanwhile"));
  });

  it("is fitted once, at its last size, when it is hidden, shown again and still settles", async () => {
    vi.useFakeTimers();
    letters(8, 16);
    const { box } = await openShown();
    box.querySelector<HTMLElement>(".xterm")!.style.padding = "0px";
    vi.advanceTimersByTime(1000);
    ipc.invoke.mockClear();
    const fits = vi.spyOn(FitAddon.prototype, "fit");
    boxChanged(false);
    box.style.height = "320px";
    for (const width of [400, 600, 800]) {
      box.style.width = `${width}px`;
      boxChanged(true);
      vi.advanceTimersByTime(30);
    }
    expect(fits).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1000);
    expect(fits).toHaveBeenCalledTimes(1);
    if (resize) expect(sizesSent()).toEqual([[resize, { sessionId: SESSION, cols: 98, rows: 20 }]]);
  });

  it("is not fitted after all when it was resized and is then hidden", async () => {
    vi.useFakeTimers();
    await openShown();
    vi.advanceTimersByTime(1000);
    const fits = vi.spyOn(FitAddon.prototype, "fit");
    const looks = vi.spyOn(Element.prototype, "getClientRects");
    boxChanged(true);
    boxChanged(false);
    looks.mockClear();
    vi.advanceTimersByTime(1000);
    expect(fits).not.toHaveBeenCalled();
    expect(looks).not.toHaveBeenCalled();
  });
});

describe("a terminal whose pane is split", () => {
  it("keeps its last line whole while its new pane has no width yet", async () => {
    const line = "deploy@web-01:~$ sudo systemctl reload nginx";
    const view = (pane: string) => <TerminalView key={pane} sessionId={SESSION} isActive />;
    letters(8, 16);
    onScreen(true);
    const { container, rerender } = render(view("whole"));
    await settled();
    await vi.waitFor(() => expect(drawn(container)).not.toBeNull());
    terminalPrints(line);
    await vi.waitFor(() => expect(screenLines(SESSION, 1)).toEqual([line]));
    const box = boxIn(container);
    box.querySelector<HTMLElement>(".xterm")!.style.padding = "0px";
    const fits = vi.spyOn(FitAddon.prototype, "fit");

    Object.assign(box.style, { width: "4px", height: "320px" });
    rerender(view("split"));
    box.style.width = "400px";
    await vi.waitFor(() => expect(fits).toHaveBeenCalled());
    expect(screenLines(SESSION, 1)).toEqual([line]);
  });
});

describe("a command that runs out of sight", () => {
  it("draws its terminal, with the output so far, only once it is first shown", async () => {
    const view = (isActive: boolean) => <CommandView sessionId={SESSION} entryId="e1" isActive={isActive} />;
    const { container, rerender } = render(view(false));
    await settled();
    ipc.listeners.get("command:data")?.({ payload: { sessionId: SESSION, data: "backup done" } });
    expect(container.querySelector(".xterm")).toBeNull();
    onScreen(true);
    rerender(view(true));
    await vi.waitFor(() => expect(drawn(container)).toContain("backup done"));
  });

  it("can be pictured like a terminal", async () => {
    render(<CommandView sessionId={SESSION} entryId="e1" isActive={false} />);
    await settled();
    ipc.listeners.get("command:data")?.({ payload: { sessionId: SESSION, data: "copied \x1b[34mdb\x1b[0m" } });
    await vi.waitFor(() => expect(terminalPicture(SESSION, 1, 40)).toEqual([[{ text: "copied " }, { text: "db", color: "#2563eb" }]]));
  });

  it("follows light and dark", async () => {
    render(<CommandView sessionId={SESSION} entryId="e1" isActive={false} />);
    await settled();
    ipc.listeners.get("command:data")?.({ payload: { sessionId: SESSION, data: "\x1b[34mdb\x1b[0m" } });
    const color = () => terminalPicture(SESSION, 1, 40)?.[0]?.[0]?.color;
    await vi.waitFor(() => expect(color()).toBe("#2563eb"));
    document.documentElement.classList.add("dark");
    act(() => void document.dispatchEvent(new CustomEvent("conduit:resolved-theme-change")));
    const inDark = color();
    document.documentElement.classList.remove("dark");
    expect(inDark).toBe("#3b82f6");
  });
});

describe("opened while Windows' high contrast mode is on", () => {
  it.each([
    ["a terminal", <TerminalView sessionId={SESSION} isActive />],
    ["a command", <CommandView sessionId={SESSION} entryId="e1" isActive />],
  ])("%s keeps a program's own colors readable from its first line", async (_kind, session) => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(forced-colors: active)", addListener() {}, removeListener() {}, addEventListener() {}, removeEventListener() {} }));
    const fitted = vi.spyOn(FitAddon.prototype, "activate");
    onScreen(true);
    render(session);
    await settled();
    expect(fitted.mock.calls.map(([terminal]) => terminal.options.minimumContrastRatio)).toEqual([7]);
  });
});

describe("when every session ends at once", () => {
  it.each([
    ["terminal", "ssh", "terminal:data", <TerminalView sessionId={SESSION} isActive={false} />],
    ["command", "command", "command:data", <CommandView sessionId={SESSION} entryId="e1" isActive={false} />],
  ] as const)("nothing a %s printed can be read any more", async (_kind, type, channel, view) => {
    useSessionStore.setState({ sessions: [{ id: SESSION, type, title: "web-01", status: "connected" }], activeSessionId: null });
    const { unmount } = render(view);
    await settled();
    ipc.listeners.get(channel)?.({ payload: { sessionId: SESSION, data: "token 1234" } });
    await vi.waitFor(() => expect(terminalPicture(SESSION, 1, 40)).toEqual([[{ text: "token 1234" }]]));
    unmount();
    act(() => useSessionStore.getState().clearAll());
    expect(terminalPicture(SESSION, 1, 40)).toBeNull();
  });

  it("a command opened afterwards runs again instead of showing its last run", async () => {
    const command = { id: SESSION, type: "command", title: "Backup", status: "connecting" } as const;
    const runs = () => ipc.invoke.mock.calls.filter(([channel]) => channel === "command_execute").length;
    useSessionStore.setState({ sessions: [command], activeSessionId: null });
    const first = render(<CommandView sessionId={SESSION} entryId="e1" isActive={false} />);
    await settled();
    expect(runs()).toBe(1);
    first.unmount();
    act(() => useSessionStore.getState().clearAll());
    act(() => useSessionStore.getState().addSession(command));
    render(<CommandView sessionId={SESSION} entryId="e1" isActive={false} />);
    await settled();
    expect(runs()).toBe(2);
  });
});

describe("a terminal's picture asked for again", () => {
  const words = (rows: number) => terminalPicture(SESSION, rows, 40)?.map((line) => line.map((run) => run.text).join(""));
  const prints = (data: string) => ipc.listeners.get("command:data")?.({ payload: { sessionId: SESSION, data } });

  /** A command that printed `data`, and the picture a card read of it. */
  async function printed(data: string) {
    const shown = render(<CommandView sessionId={SESSION} entryId="e1" isActive={false} />);
    await settled();
    prints(data);
    const terminal = commandTerminal(SESSION)!;
    await new Promise<void>((done) => terminal.write("", done));
    return { ...shown, terminal, before: terminalPicture(SESSION, 4, 40) };
  }

  it("is the one already read while the terminal is silent, without reading a line again", async () => {
    const { terminal, before } = await printed("one\r\ntwo");
    const read = vi.spyOn(Object.getPrototypeOf(terminal.buffer.active) as { getLine(row: number): unknown }, "getLine");
    expect(terminalPicture(SESSION, 4, 40)).toBe(before);
    expect(read).not.toHaveBeenCalled();
  });

  it("is read anew after output", async () => {
    await printed("one");
    prints("\r\ntwo");
    await vi.waitFor(() => expect(words(4)).toEqual(["one", "two"]));
  });

  it("is read anew after the terminal takes another size", async () => {
    const { terminal, before } = await printed("one\r\ntwo\r\nthree");
    expect(words(4)).toEqual(["one", "two", "three"]);
    terminal.resize(terminal.cols, 2);
    expect(terminalPicture(SESSION, 4, 40)).not.toBe(before);
    expect(words(4)).toEqual(["two", "three"]);
  });

  it("is read anew after the terminal is cleared", async () => {
    const { terminal } = await printed("one\r\ntwo\r\nthree");
    terminal.clear();
    expect(words(4)).toEqual(["three"]);
  });

  it("is read anew when light and dark change", async () => {
    const { before } = await printed("\x1b[34mdb\x1b[0m");
    expect(before?.[0]?.[0]?.color).toBe("#2563eb");
    document.documentElement.classList.add("dark");
    act(() => void document.dispatchEvent(new CustomEvent("conduit:resolved-theme-change")));
    const inDark = terminalPicture(SESSION, 4, 40)?.[0]?.[0]?.color;
    document.documentElement.classList.remove("dark");
    expect(inDark).toBe("#3b82f6");
  });

  it("follows a program onto its own screen, as vim takes one, and back", async () => {
    await printed("at the prompt");
    prints("\x1b[?1049h\x1b[Hediting notes.txt");
    await vi.waitFor(() => expect(words(4)).toEqual(["editing notes.txt"]));
    prints("\x1b[?1049l");
    await vi.waitFor(() => expect(words(4)).toEqual(["at the prompt"]));
  });

  it("is kept for each size a card asks for, so a Home card and a chat card do not undo each other", async () => {
    const { before } = await printed("one\r\ntwo");
    const smaller = terminalPicture(SESSION, 1, 40);
    expect(terminalPicture(SESSION, 4, 40)).toBe(before);
    expect(terminalPicture(SESSION, 1, 40)).toBe(smaller);
  });

  it("is of the new terminal when a session's terminal was made again", async () => {
    const { unmount } = await printed("the first run");
    unmount();
    disposeCommandEntry(SESSION);
    await printed("the second run");
    expect(words(4)).toEqual(["the second run"]);
  });
});
