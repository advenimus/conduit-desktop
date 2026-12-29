import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { FormField, PickerField, Select } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element) => (el.getAttribute("class") ?? "").split(" ");

describe("PickerField", () => {
  it("is a button that passes ref, id, aria-*, data-* and className, and does not send a form", () => {
    const ref = createRef<HTMLButtonElement>();
    const onClick = vi.fn();
    render(
      <PickerField ref={ref} id="picker" aria-label="New Claude chats: Opus" aria-haspopup="menu" aria-expanded={false} data-cv-hook="x" onClick={onClick} className="mt-3">
        Opus
      </PickerField>,
    );
    const field = screen.getByRole("button", { name: "New Claude chats: Opus" });
    expect(ref.current).toBe(field);
    expect(field).toHaveAttribute("type", "button");
    expect(field).toHaveAttribute("id", "picker");
    expect(field).toHaveAttribute("aria-haspopup", "menu");
    expect(field).toHaveAttribute("aria-expanded", "false");
    expect(field).toHaveAttribute("data-cv-hook", "x");
    expect(field).toHaveClass("mt-3");
    fireEvent.click(field);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("goes by its value, or by the placeholder while it is empty", () => {
    const { rerender } = render(<PickerField placeholder="Choose a credential" />);
    expect(screen.getByRole("button", { name: "Choose a credential" })).toBeVisible();
    expect(screen.getByText("Choose a credential")).toHaveClass("text-(--c-input-placeholder)", "truncate");
    rerender(
      <PickerField placeholder="Choose a credential" chip={<svg data-testid="chip" />}>
        Domain Admin
      </PickerField>,
    );
    expect(screen.getByRole("button", { name: "Domain Admin" })).toContainElement(screen.getByTestId("chip"));
    expect(screen.getByText("Domain Admin")).not.toHaveClass("text-(--c-input-placeholder)");
    expect(screen.queryByText("Choose a credential")).toBeNull();
  });

  it("has the box of a Select: height, text start, edge, fill and widths", () => {
    render(
      <>
        <Select aria-label="Select" width="md" />
        <PickerField width="md">Opus</PickerField>
      </>,
    );
    const select = screen.getByRole("combobox");
    const field = classes(screen.getByRole("button"));
    for (const name of ["h-control", "text-body", "rounded-md", "border", "border-edge", "bg-input"]) {
      expect(classes(select)).toContain(name);
      expect(field).toContain(name);
    }
    expect(classes(select)).toContain("pl-2.5");
    expect(screen.getByText("Opus")).toHaveClass("pl-2.5");
    expect(classes(select.parentElement as Element)).toEqual(expect.arrayContaining(["w-52", "shrink-0"]));
    expect(field).toEqual(expect.arrayContaining(["w-52", "shrink-0"]));
  });

  it("shows the arrow of a list, or an open folder at the same place for a file window", () => {
    render(
      <>
        <PickerField>Opus</PickerField>
        <PickerField opens="files">acme.conduit-export</PickerField>
      </>,
    );
    const [list, files] = screen.getAllByRole("button").map((field) => field.querySelectorAll("svg"));
    expect(list).toHaveLength(1);
    expect(files).toHaveLength(1);
    expect(files[0].innerHTML).not.toBe(list[0].innerHTML);
    expect(classes(files[0])).toEqual(expect.arrayContaining(["mr-1.75", "shrink-0", "text-ink-muted"]));
    expect(screen.getByRole("button", { name: "acme.conduit-export" })).not.toHaveAttribute("opens");
  });

  it("turns its edge red when a FormField has an error, and keeps the ring inside", () => {
    render(
      <FormField label="Saved credential" error="Pick a credential">
        <PickerField placeholder="Choose a credential" />
      </FormField>,
    );
    const field = screen.getByRole("button", { name: "Saved credential" });
    expect(field).toHaveClass("border-danger", "focus-visible:outline-danger");
    expect(field).not.toHaveClass("border-edge");
    expect(ownFocusLook(field)).toBe("inside");
    expect(pageFocusLook(field)).toBe("inside");
  });
});
