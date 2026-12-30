import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { BusyState } from "../..";

afterEach(cleanup);

describe("BusyState", () => {
  it("shows a large spinner over what is happening, and nothing it was not given", () => {
    const { container } = render(<BusyState text="Importing entries..." data-cv-busy="" className="h-full" />);
    expect(container.querySelector("svg")).toHaveAttribute("width", "24");
    expect(screen.getByText("Importing entries...")).toBeVisible();
    expect(container.firstElementChild).toHaveAttribute("data-cv-busy");
    expect(container.firstElementChild).toHaveClass("h-full");
    expect(container.firstElementChild?.childElementCount).toBe(2);
  });

  it("takes a second line and an action, in that order", () => {
    const { container } = render(<BusyState text="Waiting for approval..." description="Type this code on your other device" action={<button type="button">Cancel</button>} />);
    expect([...(container.firstElementChild?.children ?? [])].map((el) => el.textContent)).toEqual(["", "Waiting for approval...", "Type this code on your other device", "Cancel"]);
  });

  // The lines are centered, so each is as wide as its longest word. Only "anywhere" counts a long word as breakable there.
  it("breaks a long word instead of growing wider than the pane", () => {
    render(<BusyState text="Opening Northwind_Infrastructure..." description="Northwind_Infrastructure is on another computer" />);
    expect(screen.getByText(/^Opening/)).toHaveClass("wrap-anywhere");
    expect(screen.getByText(/another computer$/)).toHaveClass("wrap-anywhere");
  });
});
