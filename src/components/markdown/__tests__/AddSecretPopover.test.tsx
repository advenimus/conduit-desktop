import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => ({ id: "11111111-2222-4333-8444-555555555555", ref: "x" })),
  listenSync: vi.fn(() => () => undefined),
}));

const { default: AddSecretPopover } = await import("../AddSecretPopover");

describe("AddSecretPopover", () => {
  it("does not submit the form it sits in", async () => {
    const outerSubmit = vi.fn((e: { preventDefault: () => void }) => e.preventDefault());
    const onInsert = vi.fn();
    render(
      <form onSubmit={outerSubmit}>
        <AddSecretPopover ownerId="o1" onInsert={onInsert} />
      </form>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Add encrypted secret" }));
    fireEvent.change(screen.getByPlaceholderText("Leave empty to generate"), { target: { value: "v" } });
    fireEvent.click(screen.getByRole("button", { name: "Add" }));
    await waitFor(() => expect(onInsert).toHaveBeenCalled());
    expect(outerSubmit).not.toHaveBeenCalled();
  });

  it("keeps no typed value once closed, by its button or for another owner", () => {
    const { rerender } = render(<AddSecretPopover ownerId="o1" onInsert={vi.fn()} />);
    const button = () => screen.getByRole("button", { name: "Add encrypted secret" });
    const field = () => screen.queryByPlaceholderText("Leave empty to generate") as HTMLInputElement | null;

    fireEvent.click(button());
    fireEvent.change(field()!, { target: { value: "fake-typed-secret" } });
    fireEvent.click(button());
    fireEvent.click(button());
    expect(field()!.value).toBe("");

    fireEvent.change(field()!, { target: { value: "fake-typed-secret" } });
    rerender(<AddSecretPopover ownerId="o2" onInsert={vi.fn()} />);
    expect(field()?.value ?? "").toBe("");
  });
});
