import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import EntryTypeStep, { ENTRY_TYPE_CATEGORIES } from "../EntryTypeStep";

describe("the entry type picker", () => {
  it("says in plain words what each type is, under its name", () => {
    render(<EntryTypeStep onSelect={vi.fn()} />);
    const options = ENTRY_TYPE_CATEGORIES.flatMap((c) => c.items);
    expect(screen.getAllByRole("button")).toHaveLength(options.length);
    for (const option of options) {
      expect(screen.getByRole("button", { name: option.label })).toHaveAccessibleDescription(option.description);
    }
    expect(screen.getByRole("button", { name: "RDP" })).toHaveAccessibleDescription("Remote desktop");
    expect(screen.getByRole("button", { name: "Command" })).toHaveAccessibleDescription("Run a command on this computer");
  });

  it("picks the type of the tile pressed", () => {
    const onSelect = vi.fn();
    render(<EntryTypeStep onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "SSH key" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ type: "credential", credentialType: "ssh_key" }));
  });
});
