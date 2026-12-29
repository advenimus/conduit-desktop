import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { SegmentedControl } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

function ControlledSegmented() {
  const [value, setValue] = useState("dark");
  return (
    <SegmentedControl
      aria-label="Mode"
      value={value}
      onChange={setValue}
      options={[
        { value: "dark", label: "Dark" },
        { value: "light", label: "Light" },
        { value: "system", label: "System" },
      ]}
    />
  );
}

describe("SegmentedControl", () => {
  it("is a radiogroup of radios with roving focus that arrows move and select", () => {
    render(<ControlledSegmented />);
    expect(screen.getByRole("radiogroup", { name: "Mode" })).toBeInTheDocument();
    const dark = screen.getByRole("radio", { name: "Dark" });
    expect(dark).toHaveAttribute("aria-checked", "true");
    expect(dark).toHaveAttribute("tabindex", "0");
    expect(screen.getByRole("radio", { name: "Light" })).toHaveAttribute("tabindex", "-1");

    dark.focus();
    fireEvent.keyDown(dark, { key: "ArrowRight" });
    const light = screen.getByRole("radio", { name: "Light" });
    expect(light).toHaveAttribute("aria-checked", "true");
    expect(document.activeElement).toBe(light);

    fireEvent.keyDown(light, { key: "End" });
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowRight" });
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(screen.getByRole("radio", { name: "System" })).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
    expect(screen.getByRole("radio", { name: "Dark" })).toHaveAttribute("aria-checked", "true");
  });
});

describe("SegmentedControl states", () => {
  it("lifts only the chosen segment, and leaves a disabled one alone", () => {
    const onChange = vi.fn();
    render(
      <SegmentedControl
        aria-label="Key size"
        value="2048"
        onChange={onChange}
        options={[
          { value: "2048", label: "2048" },
          { value: "4096", label: "4096", disabled: true },
        ]}
      />,
    );
    const [chosen, off] = screen.getAllByRole("radio");
    expect(chosen.className).toContain("border-plate-line");
    expect(chosen.className).toContain("shadow-raised");
    expect(off.className).not.toContain("shadow-raised");
    expect(off).toBeDisabled();
    fireEvent.click(off);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("SegmentedControl pressed", () => {
  it("presses a step darker than the pointer on the track", () => {
    render(
      <SegmentedControl
        aria-label="Mode"
        value="dark"
        onChange={() => {}}
        options={[
          { value: "dark", label: "Dark" },
          { value: "light", label: "Light" },
        ]}
      />,
    );
    const other = screen.getByRole("radio", { name: "Light" });
    expect(other.className).toContain("enabled:hover:bg-hover");
    expect(other.className).toContain("enabled:active:bg-toolbar-hover");
  });
});

describe("SegmentedControl focus ring", () => {
  it("segments keep the inset ring", () => {
    render(<SegmentedControl aria-label="Mode" options={[{ value: "dark", label: "Dark" }]} value="dark" onChange={() => {}} />);
    const control = screen.getByRole("radio");
    expect(ownFocusLook(control)).toBe("inside");
    expect(pageFocusLook(control)).toBe("inside");
  });
});
