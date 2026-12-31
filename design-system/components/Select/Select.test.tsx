import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { FormField, Select } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("Select", () => {
  it("keeps its aria-label and is a native select", () => {
    const onChange = vi.fn();
    render(
      <Select aria-label="Lock the vault when idle" value="5" onChange={onChange}>
        <option value="5">5 minutes</option>
        <option value="15">15 minutes</option>
      </Select>,
    );
    const select = document.querySelector('select[aria-label="Lock the vault when idle"]') as HTMLSelectElement;
    expect(select).not.toBeNull();
    expect(select.className).toContain("appearance-none");
    fireEvent.change(select, { target: { value: "15" } });
    expect(onChange).toHaveBeenCalled();
  });

  it("is 160 wide in a row of filters and shrinks with the others when the row is short, unlike sm", () => {
    render(
      <>
        <Select aria-label="Kind" width="filter"><option>All kinds</option></Select>
        <Select aria-label="Scope" width="sm"><option>Everywhere</option></Select>
      </>,
    );
    const wrapper = (name: string) => document.querySelector(`select[aria-label="${name}"]`)!.parentElement!.className.split(" ");
    expect(wrapper("Kind")).toEqual(expect.arrayContaining(["min-w-0", "flex-[0_1_10rem]"]));
    expect(wrapper("Scope")).toEqual(expect.arrayContaining(["w-40", "shrink-0"]));
  });
});

describe("Select width", () => {
  it("fills its container by default; sm, md and lg are fixed and do not shrink", () => {
    const { container } = render(
      <>
        <Select aria-label="Full" />
        <Select aria-label="Row" width="md" />
        <Select aria-label="Picker" width="lg" />
        <Select aria-label="Mode" width="sm" />
      </>,
    );
    const wrappers = [...container.children];
    expect(classes(wrappers[0])).toContain("w-full");
    expect(classes(wrappers[1])).toEqual(expect.arrayContaining(["w-52", "shrink-0"]));
    expect(classes(wrappers[2])).toEqual(expect.arrayContaining(["w-56", "shrink-0"]));
    expect(classes(wrappers[3])).toEqual(expect.arrayContaining(["w-40", "shrink-0"]));
    for (const w of wrappers) expect(classes(w).some((c) => c.endsWith("!"))).toBe(false);
  });
});

describe("Select invalid", () => {
  it("turns its edge and ring red when a FormField has an error", () => {
    render(
      <FormField label="Gateway" error="Pick a gateway">
        <Select>
          <option>No gateway</option>
        </Select>
      </FormField>,
    );
    const select = screen.getByRole("combobox", { name: "Gateway" });
    expect(select).toHaveAttribute("aria-invalid", "true");
    expect(select).toHaveClass("border-danger", "focus-visible:outline-danger");
    expect(select).not.toHaveClass("border-edge");
  });

  it("keeps the plain edge otherwise, and can shrink in a row when it fills its container", () => {
    render(
      <Select aria-label="Pick">
        <option>One</option>
      </Select>,
    );
    const select = screen.getByRole("combobox");
    expect(select).toHaveClass("border-edge", "text-ellipsis");
    expect(select.parentElement).toHaveClass("w-full", "min-w-0");
  });
});

describe("Select focus ring", () => {
  it("keeps the inset ring", () => {
    render(
      <Select aria-label="Pick">
        <option>One</option>
      </Select>,
    );
    const select = screen.getByRole("combobox");
    expect(ownFocusLook(select)).toBe("inside");
    expect(pageFocusLook(select)).toBe("inside");
  });
});
