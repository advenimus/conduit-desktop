import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { Slider } from "../..";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Slider", () => {
  it("renders a native range with its min, mid and max labels", () => {
    render(<Slider aria-label="Scale" min={75} max={150} value={100} onChange={() => {}} marks={["75%", "100%", "150%"]} />);
    expect(screen.getByRole("slider", { name: "Scale" })).toHaveAttribute("type", "range");
    expect(screen.getByText("75%")).toBeInTheDocument();
    expect(screen.getByText("150%")).toBeInTheDocument();
  });

  const fill = () => screen.getByRole("slider").style.getPropertyValue("--slider-fill");

  it("fills the track up to the value the screen gives", () => {
    const view = render(<Slider aria-label="Scale" min={10} max={30} value={15} onChange={() => {}} />);
    expect(fill()).toBe("25%");
    view.rerender(<Slider aria-label="Scale" min={10} max={30} value={30} onChange={() => {}} />);
    expect(fill()).toBe("100%");
  });

  it("moves the fill itself when the screen holds no value, and still tells the screen", () => {
    const onInput = vi.fn();
    render(<Slider aria-label="Scale" defaultValue={40} onInput={onInput} />);
    expect(fill()).toBe("40%");
    fireEvent.input(screen.getByRole("slider"), { target: { value: "70" } });
    expect(fill()).toBe("70%");
    expect(onInput).toHaveBeenCalledTimes(1);
  });

  it("gets the 2px outside ring", () => {
    render(<Slider aria-label="Scale" />);
    expect(ownFocusLook(screen.getByRole("slider"))).toBe("outside");
  });
});
