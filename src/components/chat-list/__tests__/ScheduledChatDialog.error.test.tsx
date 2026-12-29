import { afterEach, describe, expect, it, vi } from "vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import ScheduledChatDialog from "../ScheduledChatDialog";

afterEach(cleanup);

describe("a scheduled chat that could not be saved", () => {
  it("says why beside the buttons, not at the end of the fields that scroll", async () => {
    const onClose = vi.fn();
    render(<ScheduledChatDialog chat={null} onSave={vi.fn(async () => { throw new Error("The disk is full"); })} onClose={onClose} />);
    const name = screen.getByRole("textbox", { name: "Name" });
    fireEvent.change(name, { target: { value: "Backups" } });
    fireEvent.change(screen.getByRole("textbox", { name: "Instructions" }), { target: { value: "Check the backups." } });
    fireEvent.click(screen.getByRole("button", { name: "Create" }));
    const problem = await screen.findByText("The disk is full");
    expect(name.closest(".overflow-y-auto")).not.toBeNull();
    expect(problem.closest(".overflow-y-auto")).toBeNull();
    expect(onClose).not.toHaveBeenCalled();
    expect(name).toHaveValue("Backups");
  });
});
