import { useState } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import PercentSlider, { KEYS_SETTLE_MS } from "../PercentSlider";

const onCommit = vi.fn();

function Zoom({ start = 100, commitKeys = true }: { start?: number; commitKeys?: boolean }) {
  const [value, setValue] = useState(start);
  return (
    <>
      <label htmlFor="zoom">Zoom</label>
      <PercentSlider id="zoom" min={75} max={150} value={value} onChange={setValue} onCommit={onCommit} commitKeys={commitKeys} />
      <button onClick={() => setValue(100)}>Reset</button>
    </>
  );
}

const slider = () => screen.getByRole<HTMLInputElement>("slider", { name: "Zoom" });
const percent = () => slider().getAttribute("aria-valuetext");
const press = (key: string) => {
  fireEvent.keyDown(slider(), { key });
  fireEvent.keyUp(slider(), { key });
};
const drag = (place: number) => fireEvent.change(slider(), { target: { value: String(place) } });
const wait = (ms: number) => act(() => vi.advanceTimersByTime(ms));

beforeEach(() => {
  vi.useFakeTimers();
  onCommit.mockClear();
});
afterEach(() => vi.useRealTimers());

describe("PercentSlider", () => {
  it("puts 100% in the middle and both ends at the ends", () => {
    const view = render(<Zoom />);
    expect(slider().value).toBe("50");
    view.unmount();
    const lowest = render(<Zoom start={75} />);
    expect(slider().value).toBe("0");
    lowest.unmount();
    render(<Zoom start={150} />);
    expect(slider().value).toBe("100");
  });

  it.each([
    ["ArrowRight", "105%"],
    ["ArrowUp", "105%"],
    ["ArrowLeft", "95%"],
    ["ArrowDown", "95%"],
  ])("%s goes one step away from 100%%", (key, expected) => {
    render(<Zoom />);
    press(key);
    expect(percent()).toBe(expected);
  });

  it("stops at both ends", () => {
    render(<Zoom start={145} />);
    press("ArrowRight");
    press("ArrowRight");
    expect(percent()).toBe("150%");
  });

  it("leaves a key press with a modifier alone, such as the app's own zoom shortcut", () => {
    render(<Zoom />);
    expect(fireEvent.keyDown(slider(), { key: "ArrowRight", metaKey: true })).toBe(true);
    expect(percent()).toBe("100%");
  });

  it("settles once after several key presses", () => {
    render(<Zoom />);
    press("ArrowRight");
    wait(KEYS_SETTLE_MS - 1);
    press("ArrowRight");
    wait(KEYS_SETTLE_MS - 1);
    expect(onCommit).not.toHaveBeenCalled();
    wait(1);
    expect(onCommit.mock.calls).toEqual([[110]]);
  });

  it("settles at once when the focus leaves, and not a second time", () => {
    render(<Zoom />);
    press("ArrowRight");
    fireEvent.blur(slider());
    expect(onCommit.mock.calls).toEqual([[105]]);
    wait(KEYS_SETTLE_MS);
    expect(onCommit).toHaveBeenCalledTimes(1);
  });

  it("keeps the thumb where a small move put it, and settles when the pointer lets go", () => {
    render(<Zoom />);
    drag(51);
    expect(slider().value).toBe("51");
    expect(percent()).toBe("100%");
    drag(56);
    expect(percent()).toBe("105%");
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerUp(slider());
    expect(onCommit.mock.calls).toEqual([[105]]);
  });

  it("without commitKeys the keys only change the number, and the pointer applies no more than its own move", () => {
    render(<Zoom commitKeys={false} />);
    press("ArrowRight");
    wait(KEYS_SETTLE_MS);
    fireEvent.blur(slider());
    expect(percent()).toBe("105%");
    fireEvent.pointerDown(slider());
    fireEvent.pointerUp(slider());
    expect(onCommit).not.toHaveBeenCalled();
    fireEvent.pointerDown(slider());
    drag(100);
    fireEvent.pointerUp(slider());
    expect(onCommit.mock.calls).toEqual([[150]]);
  });

  it("does not settle on the number it began with", () => {
    render(<Zoom />);
    drag(70);
    drag(50);
    fireEvent.pointerUp(slider());
    expect(onCommit).not.toHaveBeenCalled();
  });

  it("follows a number changed from outside", () => {
    render(<Zoom />);
    drag(70);
    fireEvent.click(screen.getByRole("button", { name: "Reset" }));
    expect(slider().value).toBe("50");
  });
});
