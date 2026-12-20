import { act, fireEvent, render } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import VncView from "../VncView";

const invoke = vi.fn(async (..._args: unknown[]) => undefined);
const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();
const on = (event: string, handler: (event: { payload: unknown }) => void) => {
  if (!listeners.has(event)) listeners.set(event, new Set());
  listeners.get(event)!.add(handler);
  return () => listeners.get(event)!.delete(handler);
};
vi.mock("../../../lib/electron", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  listen: async (event: string, handler: (event: { payload: unknown }) => void) => on(event, handler),
  listenSync: (event: string, handler: (event: { payload: unknown }) => void) => on(event, handler),
}));
vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const emit = (event: string, payload: unknown) => act(() => listeners.get(event)?.forEach((h) => h({ payload })));

const drawn: { x: number; y: number; width: number; height: number; first: number[] }[] = [];

class FakeImageData {
  constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
}

beforeEach(() => {
  invoke.mockClear();
  listeners.clear();
  drawn.length = 0;
  vi.stubGlobal("ImageData", FakeImageData);
  vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockImplementation(function () {
    return {
      putImageData: (image: FakeImageData, x: number, y: number) =>
        drawn.push({ x, y, width: image.width, height: image.height, first: [...image.data.slice(0, 4)] }),
    } as unknown as CanvasRenderingContext2D;
  } as never);
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const calls = (channel: string) => invoke.mock.calls.filter((c) => c[0] === channel).map((c) => c[1]);

function pixels(width: number, height: number, rgba: number[]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let i = 0; i < out.length; i += 4) out.set(rgba, i);
  return out;
}

function renderView() {
  const view = render(<VncView sessionId="s1" isActive status="connected" />);
  const canvas = view.container.querySelector("canvas")!;
  vi.spyOn(canvas, "getBoundingClientRect").mockReturnValue({ left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, x: 0, y: 0, toJSON: () => ({}) });
  return { ...view, canvas, screen: view.container.querySelector("[data-session-keyboard]") as HTMLElement };
}

describe("the VNC tab as a frame viewer", () => {
  it("asks the main process for the whole screen when it opens", () => {
    renderView();
    expect(calls("vnc_request_frame")).toEqual([{ sessionId: "s1" }]);
  });

  it("draws the frames the main process sends for its session, sized to the remote screen", () => {
    const { canvas } = renderView();

    emit("vnc:frame", { sessionId: "s1", width: 800, height: 600, regions: [{ x: 0, y: 0, width: 800, height: 600, data: pixels(800, 600, [1, 2, 3, 255]) }] });
    emit("vnc:frame", { sessionId: "s1", width: 800, height: 600, regions: [{ x: 10, y: 20, width: 2, height: 2, data: pixels(2, 2, [9, 9, 9, 255]) }] });
    emit("vnc:frame", { sessionId: "other", width: 800, height: 600, regions: [{ x: 0, y: 0, width: 1, height: 1, data: pixels(1, 1, [0, 0, 0, 255]) }] });

    expect([canvas.width, canvas.height]).toEqual([800, 600]);
    expect(drawn).toEqual([
      { x: 0, y: 0, width: 800, height: 600, first: [1, 2, 3, 255] },
      { x: 10, y: 20, width: 2, height: 2, first: [9, 9, 9, 255] },
    ]);
  });

  it("asks for the whole screen again when the remote screen changes size under a partial frame", () => {
    const { canvas } = renderView();
    invoke.mockClear();

    emit("vnc:frame", { sessionId: "s1", width: 1024, height: 768, regions: [{ x: 0, y: 0, width: 2, height: 2, data: pixels(2, 2, [5, 5, 5, 255]) }] });

    expect([canvas.width, canvas.height]).toEqual([1024, 768]);
    expect(calls("vnc_request_frame")).toEqual([{ sessionId: "s1" }]);
  });

  it("sends the user's keys to the session, and lets them go when the tab loses focus", () => {
    const { screen } = renderView();

    fireEvent.keyDown(screen, { key: "a", code: "KeyA" });
    fireEvent.keyUp(screen, { key: "a", code: "KeyA" });
    fireEvent.blur(screen);

    expect(calls("vnc_key_down")).toEqual([{ sessionId: "s1", key: "a", code: "KeyA", location: 0, metaKey: false }]);
    expect(calls("vnc_key_up")).toEqual([{ sessionId: "s1", key: "a", code: "KeyA", location: 0, metaKey: false }]);
    expect(calls("vnc_keys_release")).toEqual([{ sessionId: "s1" }]);
  });

  it("sends the pointer in remote screen pixels with the buttons held", () => {
    const { canvas } = renderView();
    emit("vnc:frame", { sessionId: "s1", width: 800, height: 600, regions: [{ x: 0, y: 0, width: 1, height: 1, data: pixels(1, 1, [0, 0, 0, 255]) }] });

    fireEvent.mouseDown(canvas, { clientX: 120, clientY: 80, button: 0, buttons: 1 });
    fireEvent.mouseUp(canvas, { clientX: 121, clientY: 80, button: 0, buttons: 0 });

    expect(calls("vnc_pointer")).toEqual([
      { sessionId: "s1", x: 120, y: 80, buttons: 1 },
      { sessionId: "s1", x: 121, y: 80, buttons: 0 },
    ]);
  });

  it("turns the wheel one notch for each step scrolled", () => {
    const { canvas, screen } = renderView();
    emit("vnc:frame", { sessionId: "s1", width: 800, height: 600, regions: [{ x: 0, y: 0, width: 1, height: 1, data: pixels(1, 1, [0, 0, 0, 255]) }] });

    fireEvent.wheel(screen, { clientX: 5, clientY: 6, deltaY: 30, deltaMode: 0 });
    fireEvent.wheel(screen, { clientX: 5, clientY: 6, deltaY: 30, deltaMode: 0 });
    fireEvent.wheel(screen, { clientX: 5, clientY: 6, deltaY: -1, deltaMode: 1 });
    void canvas;

    expect(calls("vnc_mouse_scroll")).toEqual([
      { sessionId: "s1", x: 5, y: 6, deltaY: -1, vertical: true },
    ]);
  });

  it("never asks the main process for the login", () => {
    renderView();
    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("vnc_get_ws_info");
  });

  it("shows why the session ended", () => {
    const view = render(<VncView sessionId="s1" status="disconnected" connectionError="The VNC server closed the connection." />);
    expect(view.getByText("The VNC server closed the connection.")).toBeTruthy();
  });
});
