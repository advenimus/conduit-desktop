import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import EntryTypeStep, { ENTRY_TYPE_CATEGORIES } from "../EntryTypeStep";

describe("the entry type picker", () => {
  it("says in plain words what each type is, under its name", () => {
    render(<EntryTypeStep onSelect={vi.fn()} />);
    const tiles = screen.getAllByRole("button");
    expect(tiles).toHaveLength(ENTRY_TYPE_CATEGORIES.flatMap((c) => c.items).length);
    for (const tile of tiles) {
      const [name, description] = [...tile.querySelectorAll("span")].map((s) => s.textContent);
      expect(name).toBeTruthy();
      expect(description).toBeTruthy();
    }
    expect(screen.getByRole("button", { name: "RDP" })).toHaveAccessibleDescription("Remote desktop");
    expect(screen.getByRole("button", { name: "Command" })).toHaveAccessibleDescription("Run a command on this computer");
  });

  it("picks the type of the tile pressed", () => {
    const onSelect = vi.fn();
    render(<EntryTypeStep onSelect={onSelect} />);
    fireEvent.click(screen.getByRole("button", { name: "SSH Key" }));
    expect(onSelect).toHaveBeenCalledWith(expect.objectContaining({ type: "credential", credentialType: "ssh_key" }));
  });
});
