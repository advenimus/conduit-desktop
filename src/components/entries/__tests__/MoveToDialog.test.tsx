import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import MoveToDialog, { moveTargets } from "../MoveToDialog";
import type { FolderData } from "../../../types/entry";

const FOLDERS = [
  { id: "f1", name: "Production", parent_id: null, sort_order: 0 },
  { id: "f2", name: "Databases", parent_id: "f1", sort_order: 0 },
  { id: "f3", name: "Archive", parent_id: null, sort_order: 1 },
] as unknown as FolderData[];

describe("where an item can move", () => {
  it("lists the top level, then every folder under its parent", () => {
    expect(moveTargets(FOLDERS, new Set()).map((t) => [t.id, t.depth])).toEqual([[null, 0], ["f1", 0], ["f2", 1], ["f3", 0]]);
  });

  it("rules out the folders in the list of excluded ids and what is inside them", () => {
    const targets = moveTargets(FOLDERS, new Set(["f1"]));
    expect(targets.filter((t) => t.blocked).map((t) => t.id)).toEqual(["f1", "f2"]);
  });
});

describe("the Move to dialog", () => {
  const draw = (over: Partial<Parameters<typeof MoveToDialog>[0]> = {}) => {
    const onPick = vi.fn();
    const onClose = vi.fn();
    render(<MoveToDialog title="Move web-01" folders={FOLDERS} excluded={new Set()} currentId="f1" onPick={onPick} onClose={onClose} {...over} />);
    return { onPick, onClose };
  };

  it("shows each folder as a button, indented by depth, and the current place as taken", () => {
    draw();
    expect(screen.getByRole("heading", { name: "Move web-01" })).toBeTruthy();
    expect(screen.getByRole("button", { name: /Top level/ })).toBeTruthy();
    expect((screen.getByRole("button", { name: /Production/ }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByRole("button", { name: /Databases/ }).getAttribute("style")).toContain("padding-left");
  });

  it("moves to the folder picked and closes", () => {
    const { onPick, onClose } = draw();
    fireEvent.click(screen.getByRole("button", { name: /Archive/ }));
    expect(onPick).toHaveBeenCalledWith("f3");
    expect(onClose).toHaveBeenCalled();
  });

  it("moves to the top level with null", () => {
    const { onPick } = draw();
    fireEvent.click(screen.getByRole("button", { name: /Top level/ }));
    expect(onPick).toHaveBeenCalledWith(null);
  });

  it("will not move a folder into itself or what is inside it", () => {
    const { onPick } = draw({ excluded: new Set(["f1"]), currentId: null });
    expect((screen.getByRole("button", { name: /Databases/ }) as HTMLButtonElement).disabled).toBe(true);
    fireEvent.click(screen.getByRole("button", { name: /Databases/ }));
    expect(onPick).not.toHaveBeenCalled();
  });
});
