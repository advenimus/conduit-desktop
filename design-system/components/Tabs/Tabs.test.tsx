import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { TabPanel, Tabs } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

function ControlledTabs({ variant }: { variant: "panel" | "underline" }) {
  const [value, setValue] = useState("edit");
  return (
    <>
      <Tabs
        aria-label="Editor mode"
        variant={variant}
        idBase="md"
        value={value}
        onChange={setValue}
        items={[
          { value: "edit", label: "Edit" },
          { value: "preview", label: "Preview" },
          { value: "split", label: "Split" },
        ]}
      />
      <TabPanel idBase="md" value={value}>
        Panel {value}
      </TabPanel>
    </>
  );
}

describe("Tabs", () => {
  it("panel variant: tablist, tabs with aria-selected and aria-controls, arrows and Home/End activate", () => {
    render(<ControlledTabs variant="panel" />);
    const list = screen.getByRole("tablist", { name: "Editor mode" });
    expect(list.className).toContain("h-part-title");
    const edit = screen.getByRole("tab", { name: "Edit" });
    expect(edit).toHaveAttribute("aria-selected", "true");
    expect(edit.className.split(" ")).toContain("bg-selected");
    expect(screen.getByRole("tab", { name: "Preview" }).className.split(" ")).not.toContain("bg-selected");
    expect(edit).toHaveAttribute("data-selected");
    expect(edit).toHaveAttribute("aria-controls", "md-panel-edit");
    expect(screen.getByRole("tabpanel")).toHaveAttribute("aria-labelledby", edit.id);

    edit.focus();
    fireEvent.keyDown(edit, { key: "ArrowRight" });
    expect(screen.getByRole("tab", { name: "Preview" })).toHaveAttribute("aria-selected", "true");
    expect(document.activeElement).toBe(screen.getByRole("tab", { name: "Preview" }));
    expect(screen.getByRole("tabpanel")).toHaveTextContent("Panel preview");
    fireEvent.keyDown(document.activeElement as Element, { key: "End" });
    expect(screen.getByRole("tab", { name: "Split" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(document.activeElement as Element, { key: "Home" });
    expect(screen.getByRole("tab", { name: "Edit" })).toHaveAttribute("aria-selected", "true");
    fireEvent.keyDown(document.activeElement as Element, { key: "ArrowLeft" });
    expect(screen.getByRole("tab", { name: "Split" })).toHaveAttribute("aria-selected", "true");
  });

  it("underline variant draws the selected tab with the underline token", () => {
    render(<ControlledTabs variant="underline" />);
    const list = screen.getByRole("tablist");
    expect(list.className).toContain("border-b");
    const edit = screen.getByRole("tab", { name: "Edit" });
    expect(edit.className).toContain("after:bg-(--c-tab-underline)");
    expect(screen.getByRole("tab", { name: "Preview" }).className).not.toContain("after:");
  });
});

describe("Tabs states", () => {
  it("a disabled tab cannot be chosen", () => {
    const onChange = vi.fn();
    render(<Tabs aria-label="Views" items={[{ value: "a", label: "A" }, { value: "b", label: "B", disabled: true }]} value="a" onChange={onChange} />);
    const off = screen.getByRole("tab", { name: "B" });
    fireEvent.click(off);
    fireEvent.keyDown(screen.getByRole("tab", { name: "A" }), { key: "ArrowRight" });
    expect(off).toBeDisabled();
    expect(off).toHaveAttribute("aria-selected", "false");
    expect(onChange).not.toHaveBeenCalledWith("b");
  });
  it("tabs keep the inset ring", () => {
    render(<Tabs aria-label="Views" items={[{ value: "a", label: "A" }]} value="a" onChange={() => {}} />);
    const control = screen.getByRole("tab");
    expect(pageFocusLook(control)).toBe("inside");
    expect(ownFocusLook(control)).toBe("inside");
  });
});
