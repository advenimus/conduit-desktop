import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, render } from "@testing-library/react";
import { ToastController, setPushOverlayState, toast } from "../Toast";
import type { SerializedToast } from "../../../types/toast";

let pushed: SerializedToast[] = [];
const live = () => pushed.filter((t) => !t.exiting).map((t) => t.title);

beforeEach(() => {
  vi.useFakeTimers();
  pushed = [];
  window.electron = { platform: "darwin", invoke: vi.fn(), send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  setPushOverlayState((toasts) => {
    pushed = toasts;
  });
  render(<ToastController />);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

const away = () => act(() => void window.dispatchEvent(new Event("blur")));
const back = () => act(() => void window.dispatchEvent(new Event("focus")));
const wait = (ms: number) => act(() => void vi.advanceTimersByTime(ms));

describe("toast timers", () => {
  it("dismiss a toast five seconds after it shows while the window is in front", () => {
    act(() => void toast.info("Saved"));
    expect(live()).toEqual(["Saved"]);
    wait(5300);
    expect(live()).toEqual([]);
  });

  it("wait while the window is not in front, so a toast raised in another app is still there on return", () => {
    away();
    act(() => void toast.info("Backup finished"));
    wait(60_000);
    expect(live()).toEqual(["Backup finished"]);
    back();
    wait(1000);
    expect(live()).toEqual(["Backup finished"]);
    wait(5300);
    expect(live()).toEqual([]);
  });

  it("pause a toast that was already showing when the window lost focus, and keep what time it had left", () => {
    act(() => void toast.info("Copied"));
    wait(3000);
    away();
    wait(30_000);
    expect(live()).toEqual(["Copied"]);
    back();
    wait(1000);
    expect(live()).toEqual(["Copied"]);
    wait(3000);
    expect(live()).toEqual([]);
  });

  it("keep a persistent toast until it is dismissed", () => {
    act(() => void toast.info("Needs attention", { persistent: true }));
    away();
    back();
    wait(60_000);
    expect(live()).toEqual(["Needs attention"]);
  });
});
