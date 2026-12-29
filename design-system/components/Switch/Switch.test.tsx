import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Switch } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Switch", () => {
  it("is a button with role=switch and aria-checked", () => {
    const onChange = vi.fn();
    render(<Switch checked={false} onChange={onChange} label="Local Backup" />);
    const sw = screen.getByRole("switch", { name: "Local Backup" });
    expect(sw.tagName).toBe("BUTTON");
    expect(sw).toHaveAttribute("aria-checked", "false");
    fireEvent.click(sw);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("differs between off and on by shape: a hollow track with a small dot, a filled one with a large dot", () => {
    const view = render(<Switch checked={false} onChange={() => {}} label="Off" />);
    const sw = screen.getByRole("switch");
    const dot = () => sw.firstElementChild?.getAttribute("class") ?? "";
    expect(sw.className).toContain("bg-input");
    expect(sw.className).toContain("border-edge");
    // One size of dot, shrunk when off, so its size and its place move together.
    expect(dot()).toContain("size-3.5");
    expect(dot()).toContain("scale-[calc(10/14)]");
    expect(sw.className).toContain("enabled:active:bg-selected");
    view.rerender(<Switch checked onChange={() => {}} label="On" />);
    expect(sw.className).toContain("bg-btn-primary");
    expect(dot()).toContain("size-3.5");
    expect(dot()).not.toContain("scale-");
    expect(dot()).toContain("translate-x-4");
    expect(sw.className).toContain("enabled:active:bg-btn-primary-edge");
  });
});

describe("Switch focus ring", () => {
  it("gets the 2px outside ring, since it is filled with the ring's own blue", () => {
    render(<Switch checked={false} onChange={() => {}} label="Toggle" />);
    const control = screen.getByRole("switch");
    expect(ownFocusLook(control)).toBe("outside");
    expect(pageFocusLook(control)).toBe("outside");
  });

  it("the ring appears at once: outline-color is never animated", () => {
    // Tailwind v4's transition-colors includes outline-color, so a new ring would fade in from the text color.
    render(<Switch checked={false} onChange={() => {}} label="Toggle" />);
    const classes = screen.getByRole("switch").className;
    expect(classes).not.toContain("transition-colors");
    expect(classes).toContain("transition-[color,background-color,border-color]");
  });
});
