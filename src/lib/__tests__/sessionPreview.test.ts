/**
 * Session cards share one timer: it runs only while a card is in view and the window shows, and
 * each card refreshes its picture once per tick.
 */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { holdDialogOpen } from "../dialogPresence";
import { PREVIEW_INTERVAL_MS, activePreviewTimers, coverCrop, fitWithin, watchPreview } from "../sessionPreview";

let hidden = false;

beforeEach(() => {
  vi.useFakeTimers();
  hidden = false;
  Object.defineProperty(document, "hidden", { configurable: true, get: () => hidden });
});

afterEach(() => {
  vi.useRealTimers();
});

describe("watchPreview", () => {
  it("refreshes every watching card once per tick on one shared timer, and stops when none watch", () => {
    const a = vi.fn();
    const b = vi.fn();
    const stopA = watchPreview(a);
    const stopB = watchPreview(b);
    expect(activePreviewTimers()).toBe(1);

    a.mockClear();
    b.mockClear();
    vi.advanceTimersByTime(PREVIEW_INTERVAL_MS * 3);
    expect(a).toHaveBeenCalledTimes(3);
    expect(b).toHaveBeenCalledTimes(3);

    stopA();
    vi.advanceTimersByTime(PREVIEW_INTERVAL_MS);
    expect(a).toHaveBeenCalledTimes(3);
    expect(b).toHaveBeenCalledTimes(4);

    stopB();
    expect(activePreviewTimers()).toBe(0);
  });

  it("does no work while the window is hidden", () => {
    const a = vi.fn();
    hidden = true;
    const stop = watchPreview(a);
    vi.advanceTimersByTime(PREVIEW_INTERVAL_MS * 5);
    expect(a).not.toHaveBeenCalled();
    hidden = false;
    vi.advanceTimersByTime(PREVIEW_INTERVAL_MS);
    expect(a).toHaveBeenCalledOnce();
    stop();
  });

  it("waits while a dialog covers the page, and goes on when it closes", () => {
    const a = vi.fn();
    const stop = watchPreview(a);
    a.mockClear();
    const close = holdDialogOpen();
    vi.advanceTimersByTime(PREVIEW_INTERVAL_MS * 5);
    expect(a).not.toHaveBeenCalled();
    close();
    vi.advanceTimersByTime(PREVIEW_INTERVAL_MS);
    expect(a).toHaveBeenCalledOnce();
    stop();
  });

  it("refreshes a card at once when it starts watching", () => {
    const a = vi.fn();
    const stop = watchPreview(a);
    expect(a).toHaveBeenCalledOnce();
    stop();
  });
});

describe("fitWithin", () => {
  it("scales a screen down to fit the card, keeping its shape", () => {
    expect(fitWithin(1920, 1080, 320, 150)).toEqual({ width: 267, height: 150 });
    expect(fitWithin(800, 200, 320, 150)).toEqual({ width: 320, height: 80 });
    expect(fitWithin(100, 50, 320, 150)).toEqual({ width: 100, height: 50 });
    expect(fitWithin(0, 0, 320, 150)).toEqual({ width: 0, height: 0 });
  });
});

describe("coverCrop", () => {
  it("takes the middle part that has the box's shape", () => {
    expect(coverCrop(1920, 1080, 480, 135)).toEqual({ x: 0, y: 270, width: 1920, height: 540 });
    expect(coverCrop(1200, 200, 400, 100)).toEqual({ x: 200, y: 0, width: 800, height: 200 });
    expect(coverCrop(800, 600, 400, 300)).toEqual({ x: 0, y: 0, width: 800, height: 600 });
  });

  it("is nothing while the screen or the box has no size", () => {
    expect(coverCrop(0, 0, 400, 130)).toBeNull();
    expect(coverCrop(800, 600, 0, 130)).toBeNull();
  });
});
