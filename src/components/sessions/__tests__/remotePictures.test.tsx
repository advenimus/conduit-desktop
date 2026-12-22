// A remote desktop's view tells the main process whether it can be seen, so pictures nobody sees are never sent.
import { act, cleanup, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RdpView from "../RdpView";
import VncView from "../VncView";

type Listener = (payload: unknown) => void;

const bridge = {
  listeners: new Map<string, Set<Listener>>(),
  on(channel: string, listener: Listener): () => void {
    const own = bridge.listeners.get(channel) ?? new Set<Listener>();
    bridge.listeners.set(channel, own.add(listener));
    return () => void own.delete(listener);
  },
  invoke: vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => undefined),
};

const resized = new Set<() => void>();
let boxShown = true;

/** The view's box is shown or hidden, as when its tab goes to the front or the back. */
const showBox = (shown: boolean) => act(async () => { boxShown = shown; resized.forEach((run) => run()); });

beforeEach(() => {
  bridge.listeners.clear();
  bridge.invoke.mockClear();
  resized.clear();
  boxShown = true;
  vi.stubGlobal("electron", bridge);
  vi.stubGlobal("matchMedia", () => ({ matches: false, addEventListener() {}, removeEventListener() {} }));
  vi.stubGlobal("ResizeObserver", class {
    constructor(private readonly run: () => void) {}
    observe() { resized.add(this.run); }
    unobserve() {}
    disconnect() { resized.delete(this.run); }
  });
  vi.spyOn(Element.prototype, "getClientRects").mockImplementation(() => ({ length: boxShown ? 1 : 0 }) as DOMRectList);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue(null);
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const views = {
  rdp: (props: { isActive?: boolean; status?: "connected" | "connecting" }) => <RdpView sessionId="s1" width={800} height={600} {...props} />,
  vnc: (props: { isActive?: boolean; status?: "connected" | "connecting" }) => <VncView sessionId="s1" {...props} />,
};

describe.each(["rdp", "vnc"] as const)("a %s view", (protocol) => {
  const view = views[protocol];
  /** What the view told the main process about its picture, in order. */
  const told = () => bridge.invoke.mock.calls.flatMap(([command, args]) => {
    if (command === `${protocol}_set_on_screen`) return [(args as { onScreen: boolean }).onScreen ? "on screen" : "out of sight"];
    return command === `${protocol}_request_frame` ? ["empty"] : [];
  });

  it("says when its tab goes to the back and when it comes to the front again", async () => {
    render(view({}));
    expect(told()).toEqual(["on screen"]);
    await showBox(false);
    await showBox(true);
    expect(told()).toEqual(["on screen", "out of sight", "on screen"]);
  });

  it("stays on screen in the half of a split that has no focus", async () => {
    const { rerender } = render(view({ isActive: true }));
    rerender(view({ isActive: false }));
    await showBox(true);
    expect(told()).toEqual(["on screen"]);
  });

  it("says its canvas is empty when it opens in a back tab, so a card can bring the picture", () => {
    boxShown = false;
    render(view({}));
    expect(told()).toEqual(["out of sight", "empty"]);
  });

  it("says it is out of sight when it goes away while its session runs on", () => {
    render(view({})).unmount();
    expect(told()).toEqual(["on screen", "out of sight"]);
  });

  it("says again where it is after a reconnect, which starts a new session", async () => {
    const { rerender } = render(view({}));
    await showBox(false);
    rerender(view({ status: "connecting" }));
    bridge.invoke.mockClear();
    rerender(view({ status: "connected" }));
    expect(told()).toEqual(["out of sight", "empty"]);
  });
});

it("asks for no new remote desktop size when the screen's pixel density changes while its tab is in the back", async () => {
  const densityChanged = new Set<() => void>();
  vi.stubGlobal("devicePixelRatio", 2);
  vi.stubGlobal("matchMedia", () => ({ matches: true, addEventListener: (_: string, run: () => void) => densityChanged.add(run), removeEventListener() {} }));
  const box = { width: 0, height: 0 };
  vi.spyOn(Element.prototype, "clientWidth", "get").mockImplementation(() => box.width);
  vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => box.height);
  render(<RdpView sessionId="s1" width={800} height={600} status="connected" />);
  const sizes = () => bridge.invoke.mock.calls.filter(([command]) => command === "rdp_resize").map(([, args]) => args);
  bridge.invoke.mockClear();
  densityChanged.forEach((run) => run());
  expect(sizes()).toEqual([]);
  Object.assign(box, { width: 900, height: 700 });
  densityChanged.forEach((run) => run());
  expect(sizes()).toEqual([expect.objectContaining({ width: 1800, height: 1400 })]);
});
