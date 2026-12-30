import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Checkbox } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Checkbox", () => {
  it("is a label wrapping input[type=checkbox] and the text (ui-forms.mjs setCheckbox)", () => {
    const onChange = vi.fn();
    render(
      <Checkbox checked={false} onChange={onChange}>
        Remember this device
      </Checkbox>,
    );
    const label = [...document.querySelectorAll("label")].find((l) => (l.textContent ?? "").includes("Remember this device"));
    const box = label?.querySelector("input[type=checkbox]") as HTMLInputElement;
    expect(box).toBeTruthy();
    expect(box.className).toContain("size-4");
    expect(box.className).toContain("rounded");
    box.click();
    expect(onChange).toHaveBeenCalledWith(true);
  });
});

describe("Checkbox states", () => {
  it("shows on with a check mark as well as the key fill", () => {
    const view = render(<Checkbox checked={false} onChange={() => {}}>Remember</Checkbox>);
    const box = screen.getByRole("checkbox");
    expect(box.className).toContain("border-edge");
    expect(box.nextElementSibling?.getAttribute("class")).toContain("peer-checked:block");
    view.rerender(<Checkbox checked onChange={() => {}}>Remember</Checkbox>);
    expect(box.className).toContain("bg-btn-primary");
  });

  it("has a pressed fill, off and on", () => {
    const view = render(<Checkbox checked={false} onChange={() => {}}>Remember</Checkbox>);
    const box = screen.getByRole("checkbox");
    expect(box.className).toContain("enabled:active:bg-selected");
    view.rerender(<Checkbox checked onChange={() => {}}>Remember</Checkbox>);
    expect(box.className).toContain("enabled:active:bg-btn-primary-edge");
  });

  it("draws its own check mark, so it has the same weight with every icon set", () => {
    render(<Checkbox checked onChange={() => {}}>Remember</Checkbox>);
    const mark = screen.getByRole("checkbox").nextElementSibling;
    expect(mark?.tagName.toLowerCase()).toBe("svg");
    expect(mark).toHaveAttribute("stroke-width", "1.75");
    expect(mark).toHaveAttribute("aria-hidden", "true");
  });

  it("fades the box and the words together when disabled", () => {
    render(<Checkbox checked={false} onChange={() => {}} disabled>Remember</Checkbox>);
    expect(screen.getByRole("checkbox")).toBeDisabled();
    expect(screen.getByText("Remember").closest("label")?.className).toContain("opacity-50");
  });
});

describe("Checkbox words", () => {
  it("neither the label nor the description ends in one lonely word", () => {
    render(<Checkbox checked={false} onChange={() => {}} description="Opens this vault when Conduit starts, without the password.">Unlock automatically at startup</Checkbox>);
    const words = screen.getByText("Unlock automatically at startup").parentElement!;
    expect(words).toHaveClass("text-pretty");
    expect(words).toContainElement(screen.getByText(/without the password/));
  });
});

describe("Checkbox focus ring", () => {
  it("gets the 2px outside ring", () => {
    render(<Checkbox checked={false} onChange={() => {}}>Remember</Checkbox>);
    const control = screen.getByRole("checkbox");
    expect(ownFocusLook(control)).toBe("outside");
    expect(pageFocusLook(control)).toBe("outside");
  });
});
