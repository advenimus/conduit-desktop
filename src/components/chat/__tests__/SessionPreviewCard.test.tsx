// The live picture on a Home card: how much of the screen it shows, and that it costs nothing once out of sight.
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PREVIEW_INTERVAL_MS, activePreviewTimers } from "../../../lib/sessionPreview";
import type { PictureLine } from "../../sessions/terminalPicture";

const terminal = vi.hoisted(() => ({ picture: vi.fn((_id: string, _rows: number, _columns: number): unknown => null) }));
vi.mock("../../sessions/TerminalView", () => ({ terminalPicture: terminal.picture }));
const { default: SessionPreview } = await import("../SessionPreview");

const asked: string[] = [];
let answers: Record<string, () => Promise<unknown>> = {};
let hidden = false;
const drawImage = vi.fn();

/** Says to every watched element whether it can be seen: another tab, another pane or scrolling takes it out of view alike. */
let see: (...inView: boolean[]) => void = () => undefined;

/** 370 x 108 is the room for text in a card's box; 20 letters are 100 wide and 12 high. */
const BOX = { width: 370, height: 108 };

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  asked.length = 0;
  answers = {};
  drawImage.mockClear();
  terminal.picture.mockReset().mockReturnValue(null);
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
  const observers = new Set<(changes: { isIntersecting: boolean }[]) => void>();
  see = (...inView) => observers.forEach((tell) => tell(inView.map((isIntersecting) => ({ isIntersecting }))));
  vi.stubGlobal("IntersectionObserver", class {
    constructor(private readonly tell: (changes: { isIntersecting: boolean }[]) => void) {}
    observe() { observers.add(this.tell); }
    disconnect() { observers.delete(this.tell); }
  });
  vi.stubGlobal("electron", {
    on: () => () => undefined,
    invoke: (channel: string) => {
      asked.push(channel);
      return (answers[channel] ?? (async () => false))();
    },
  });
  vi.stubGlobal("devicePixelRatio", 2);
  vi.spyOn(Element.prototype, "clientWidth", "get").mockReturnValue(BOX.width);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockReturnValue(BOX.height);
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({ width: 100, height: 12 } as DOMRect);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as never);
});

afterEach(() => {
  cleanup();
  document.body.innerHTML = "";
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(document, "hidden");
});

const show = (connectionType: string, connecting = false) => render(<SessionPreview form="card" sessionId="s1" connectionType={connectionType} connecting={connecting} />);
const inView = (...changes: boolean[]) => act(async () => see(...changes));
const ticks = (count: number) => act(async () => { await vi.advanceTimersByTimeAsync(PREVIEW_INTERVAL_MS * count); });

function openView(width: number, height: number): HTMLCanvasElement {
  const canvas = Object.assign(document.createElement("canvas"), { width, height });
  canvas.dataset.cvSessionScreen = "s1";
  document.body.append(canvas);
  return canvas;
}

const lines = (count: number): PictureLine[] => Array.from({ length: count }, (_, i) => [{ text: `line ${i + 1}` }]);

describe("a terminal on a Home card", () => {
  it("reads the whole lines and letters that fit, and two lines and two letters more, to fade out", async () => {
    show("ssh");
    await inView(true);
    expect(terminal.picture).toHaveBeenLastCalledWith("s1", 9 + 2, 74 + 2);
  });

  it("starts at the top, with nothing faded, while its lines fit", async () => {
    terminal.picture.mockReturnValue(lines(9));
    const { container } = show("ssh");
    await inView(true);
    const pre = container.querySelector("pre")!;
    expect(pre.textContent).toBe(`${Array.from({ length: 9 }, (_, i) => `line ${i + 1}`).join("\n")}\n`);
    expect(pre.classList).toContain("top-0");
    expect(container.querySelector("[class*='mask-']")).toBeNull();
  });

  it("stands on its newest line, with the fade at the other end, when more was printed than fits", async () => {
    terminal.picture.mockReturnValue(lines(11));
    const { container } = show("ssh");
    await inView(true);
    const pre = container.querySelector("pre")!;
    expect(pre.classList).toContain("bottom-0");
    expect(container.querySelector("[class*='mask-t-from-']")).not.toBeNull();
    expect(container.querySelector("[class*='mask-b-']")).toBeNull();
  });

  it("fades out at the right only while its lines are wider than the card", async () => {
    terminal.picture.mockReturnValue(lines(3));
    const width = vi.spyOn(Element.prototype, "scrollWidth", "get").mockReturnValue(BOX.width + 8);
    const { container } = show("ssh");
    await inView(true);
    expect(container.querySelector("[class*='mask-r-from-']")).not.toBeNull();
    width.mockReturnValue(BOX.width);
    terminal.picture.mockReturnValue(lines(2));
    await ticks(1);
    expect(container.querySelector("[class*='mask-']")).toBeNull();
  });

  it("shows each stretch of text as the terminal does", async () => {
    terminal.picture.mockReturnValue([[{ text: "ok", color: "rgb(74, 222, 128)", bold: true }, { text: " bar", background: "rgb(1, 2, 3)", dim: true }]]);
    show("ssh");
    await inView(true);
    expect(screen.getByText("ok")).toHaveStyle({ color: "rgb(74, 222, 128)" });
    expect(screen.getByText("ok").classList).toContain("font-bold");
    expect(screen.getByText("bar")).toHaveStyle({ backgroundColor: "rgb(1, 2, 3)" });
  });

  it("says what a click does when there is no terminal to picture, and not before it looked", async () => {
    show("ssh");
    expect(screen.queryByText("Click to show it")).toBeNull();
    await inView(true);
    expect(screen.getByText("Click to show it")).toBeInTheDocument();
  });
});

describe("a remote desktop on a Home card", () => {
  it("fills the box at the screen's sharpness, cut evenly and not stretched", async () => {
    const view = openView(1920, 1080);
    const { container } = show("rdp");
    await inView(true);
    const canvas = container.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual([740, 216]);
    const [source, x, y, width, height, ...target] = drawImage.mock.calls[0];
    expect(source).toBe(view);
    expect(target).toEqual([0, 0, 740, 216]);
    expect([x, width]).toEqual([0, 1920]);
    expect(width / height).toBeCloseTo(740 / 216);
    expect(y).toBeCloseTo((1080 - height) / 2);
  });

  it("comes back once a view of it is open again", async () => {
    show("vnc");
    await inView(true);
    expect(screen.getByText("Click to show it")).toBeInTheDocument();
    openView(1280, 800);
    await ticks(1);
    expect(screen.queryByText("Click to show it")).toBeNull();
    expect(drawImage).toHaveBeenCalled();
  });
});

describe("a screen on a chat's card, which can be five times as wide as it is high", () => {
  it("is shown whole, at its own shape and sharpness", async () => {
    openView(1920, 1080);
    const { container } = render(<SessionPreview sessionId="s1" connectionType="rdp" />);
    await inView(true);
    const canvas = container.querySelector("canvas")!;
    expect([canvas.width, canvas.height]).toEqual([384, 216]);
    expect(drawImage).toHaveBeenLastCalledWith(expect.anything(), 0, 0, 384, 216);
  });

  it("is shown whole for a web page too", async () => {
    answers.web_session_preview = async () => "data:image/jpeg;base64,AAAA";
    const { container } = render(<SessionPreview sessionId="s1" connectionType="web" />);
    await inView(true);
    expect(container.querySelector("img")).toHaveClass("size-full", "object-contain");
  });

  it("a terminal keeps its newest line whole, as on Home", async () => {
    terminal.picture.mockImplementation((_id, rows) => Array.from({ length: rows }, (_, i): PictureLine => [{ text: `line ${i + 1}` }]));
    const { container } = render(<SessionPreview sessionId="s1" connectionType="ssh" />);
    await inView(true);
    expect(container.querySelector("pre")?.classList).toContain("bottom-0");
  });
});

describe("a web page on a Home card", () => {
  it("fills the box from the top of the page, not stretched", async () => {
    answers.web_session_preview = async () => "data:image/jpeg;base64,AAAA";
    const { container } = show("web");
    await inView(true);
    expect(container.querySelector("img")?.className.split(" ")).toEqual(expect.arrayContaining(["size-full", "object-cover", "object-top"]));
  });

  it("says what a click does when the page gives no picture", async () => {
    answers.web_session_preview = async () => "";
    show("web");
    expect(screen.queryByText("Click to show it")).toBeNull();
    await inView(true);
    expect(screen.getByText("Click to show it")).toBeInTheDocument();
  });
});

describe("a card's picture out of sight", () => {
  const work = () => asked.length + terminal.picture.mock.calls.length;

  it.each([
    ["ssh", null],
    ["rdp", "rdp_card_picture"],
    ["vnc", "vnc_card_picture"],
    ["web", "web_session_preview"],
  ])("of a %s session costs nothing: before it is seen, after it leaves, and after it is gone", async (kind, channel) => {
    openView(1920, 1080);
    const { unmount } = show(kind);
    await ticks(4);
    expect(work()).toBe(0);
    expect(activePreviewTimers()).toBe(0);

    await inView(true);
    await ticks(3);
    expect(work()).toBeGreaterThan(1);
    expect(activePreviewTimers()).toBe(1);
    if (channel) expect(new Set(asked)).toEqual(new Set([channel]));

    await inView(false);
    const afterLeaving = work();
    expect(activePreviewTimers()).toBe(0);
    await ticks(10);
    expect(work()).toBe(afterLeaving);

    await inView(true);
    unmount();
    const afterClosing = work();
    expect(activePreviewTimers()).toBe(0);
    await ticks(10);
    expect(work()).toBe(afterClosing);
  });

  it.each(["ssh", "rdp", "vnc", "web"])("of a %s session asks for nothing while the window is hidden, and goes on when it shows", async (kind) => {
    openView(1920, 1080);
    show(kind);
    await inView(true);
    hidden = true;
    const before = work();
    await ticks(10);
    expect(work()).toBe(before);
    hidden = false;
    await ticks(3);
    expect(work()).toBeGreaterThan(before);
  });

  it("goes by the last change when it came and went between two frames", async () => {
    show("ssh");
    await inView(true, false);
    expect(activePreviewTimers()).toBe(0);
    await inView(false, true);
    expect(activePreviewTimers()).toBe(1);
  });

  it("of a session still connecting asks for nothing", async () => {
    show("web", true);
    await inView(true);
    await ticks(4);
    expect(screen.getByText("Connecting...")).toBeInTheDocument();
    expect(work()).toBe(0);
    expect(activePreviewTimers()).toBe(0);
  });

  it("shares one timer with the other cards", async () => {
    render(<>{["ssh", "rdp", "web"].map((kind) => <SessionPreview key={kind} form="card" sessionId={kind} connectionType={kind} />)}</>);
    await inView(true);
    expect(activePreviewTimers()).toBe(1);
  });
});
