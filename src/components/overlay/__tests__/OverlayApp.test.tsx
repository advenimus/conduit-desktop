import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import OverlayApp from "../OverlayApp";
import type { OverlayState } from "../../../types/toast";

let push: (state: OverlayState) => void = () => {};
const send = vi.fn();

beforeEach(() => {
  send.mockReset();
  vi.stubGlobal("electron", {
    platform: "darwin",
    invoke: vi.fn(),
    send,
    removeListener: vi.fn(),
    on: vi.fn((event: string, handler: (payload: unknown) => void) => {
      if (event === "overlay:state-updated") push = (state) => act(() => handler(state));
      return () => {};
    }),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

const FOUR: OverlayState = {
  update: null,
  toasts: [
    { id: "a", type: "success", title: "Username copied" },
    { id: "b", type: "info", title: "Sidebar pinned" },
    { id: "c", type: "warning", title: "Sync paused", actions: [{ id: "c:0", label: "Retry" }] },
    { id: "d", type: "error", title: "No password available" },
  ],
};

describe("OverlayApp", () => {
  it("renders nothing until the main window pushes content", () => {
    const { container } = render(<OverlayApp />);
    expect(container.firstChild).toBeNull();
  });

  it("stacks the update above the toasts in order, from the foot of the window up", () => {
    const { container } = render(<OverlayApp />);
    push({ ...FOUR, update: { state: "downloading", version: "2.4.0", progress: 3 } });
    const scroller = container.firstChild as HTMLElement;
    expect(scroller).toHaveClass("h-screen", "flex-col-reverse", "overflow-y-auto");
    const stack = scroller.firstElementChild as HTMLElement;
    // The room for a message's shadow, which OverlayManager counts with.
    expect(stack).toHaveClass("px-3", "pb-5");
    const ids = [...stack.children].map((c) => c.getAttribute("data-toast"));
    expect(ids).toEqual(["update-notification", "a", "b", "c", "d"]);
  });

  it("slides the messages above one that left to their new place, and leaves the ones below alone", () => {
    const heights = vi.spyOn(HTMLElement.prototype, "offsetHeight", "get").mockImplementation(function (this: HTMLElement) {
      return this.dataset.toast === undefined ? this.children.length * 50 : 50;
    });
    const tops = vi.spyOn(HTMLElement.prototype, "offsetTop", "get").mockImplementation(function (this: HTMLElement) {
      return [...(this.parentElement?.children ?? [])].indexOf(this) * 50;
    });
    const card = (id: string) => document.querySelector(`[data-toast="${id}"]`) as HTMLElement;
    const started = new Map<string, string>();
    render(<OverlayApp />);
    push(FOUR);
    for (const id of ["a", "b", "d"]) {
      const { style } = card(id);
      const set = Object.getOwnPropertyDescriptor(Object.getPrototypeOf(style), "translate");
      let value = "";
      Object.defineProperty(style, "translate", { configurable: true, get: () => value, set: (v: string) => { if (v !== "") started.set(id, v); value = v; set?.set?.call(style, v); } });
    }
    push({ ...FOUR, toasts: FOUR.toasts.filter((t) => t.id !== "c") });
    expect(Object.fromEntries(started)).toEqual({ a: "0 -50px", b: "0 -50px" });
    expect(card("a").style.translate).toBe("");
    heights.mockRestore();
    tops.mockRestore();
  });

  it("sends dismiss, toast action and update action messages", () => {
    render(<OverlayApp />);
    push({ ...FOUR, update: { state: "error", version: "2.4.0" } });
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(send).toHaveBeenCalledWith("overlay:action-clicked", { actionId: "c:0" });
    const dismiss = document.querySelector('[data-toast="d"]')?.querySelector('button[aria-label="Dismiss"]') as HTMLElement;
    fireEvent.click(dismiss);
    expect(send).toHaveBeenCalledWith("overlay:dismiss-toast", { toastId: "d" });
    fireEvent.click(screen.getByRole("button", { name: "Download from the website" }));
    expect(send).toHaveBeenCalledWith("overlay:update-action", { action: "website" });
  });

  it("turns click-through off over a toast and back on outside, through data-toast", () => {
    const { container } = render(<OverlayApp />);
    push(FOUR);
    fireEvent.mouseMove(screen.getByText("Sync paused"));
    expect(send).toHaveBeenLastCalledWith("overlay:set-mouse-ignore", { ignore: false });
    fireEvent.mouseMove(container.firstChild as HTMLElement);
    expect(send).toHaveBeenLastCalledWith("overlay:set-mouse-ignore", { ignore: true, forward: true });
  });
});

it("ignores clicks meant for the notice underneath while another slides into its place", () => {
  const notice = (id: string) => ({ id, type: "waiting" as const, title: id, actions: [{ id: id + ":0", label: "Allow once" }] });
  const now = vi.spyOn(performance, "now").mockReturnValue(1000);
  let top = 450;
  const places = vi.spyOn(HTMLButtonElement.prototype, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
    return new DOMRect(20, this.closest('[data-toast="a"]') ? top : 550, 100, 26);
  });
  try {
    render(<OverlayApp />);
    push({ update: null, toasts: [notice("a"), notice("b")] });
    const [a, b] = screen.getAllByText("Allow once");
    fireEvent.click(b, { detail: 1 });
    expect(send).toHaveBeenCalledWith("overlay:action-clicked", { actionId: "b:0" });
    now.mockReturnValue(1120);
    push({ update: null, toasts: [notice("a")] });
    top = 550;
    now.mockReturnValue(1300);
    fireEvent.transitionEnd(a.closest("[data-toast]")!, { propertyName: "translate" });
    now.mockReturnValue(1500);
    fireEvent.click(a, { detail: 1 });
    expect(send).toHaveBeenCalledTimes(1);
    now.mockReturnValue(1850);
    fireEvent.click(a, { detail: 1 });
    expect(send).toHaveBeenLastCalledWith("overlay:action-clicked", { actionId: "a:0" });
  } finally {
    places.mockRestore();
    now.mockRestore();
  }
});
