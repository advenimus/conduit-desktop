import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FormattingBar from "../FormattingBar";

describe("FormattingBar", () => {
  it("keeps text style and headings in the bar and offers the later groups again under More formatting", () => {
    const onAction = vi.fn();
    render(<FormattingBar onAction={onAction} />);
    for (const name of ["Bold", "Italic", "Strikethrough", "Heading 1", "Heading 2"]) {
      expect(screen.getByRole("button", { name }).closest(".hidden")).toBeNull();
    }
    for (const name of ["Link", "Image", "Code", "Table", "Blockquote"]) {
      const button = screen.getByRole("button", { name });
      expect(button.parentElement?.className).toContain("hidden @min-[26rem]:flex");
      // A button's own display would win over a "hidden" on it, and the bar would show both the button and More.
      expect(button).not.toHaveClass("hidden");
    }
    const more = screen.getByRole("button", { name: "More formatting" });
    expect(more.parentElement?.className).toContain("@min-[26rem]:hidden");
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "Table" }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ title: "Table" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("leaves out More only where every action it holds stands in the bar", () => {
    render(<FormattingBar onAction={() => {}} />);
    const more = screen.getByRole("button", { name: "More formatting" });
    const goesFrom = /@min-\[([^\]]+)\]:hidden/.exec(more.parentElement!.className)![1];
    fireEvent.click(more);
    const held = screen.getAllByRole("menuitem").map((item) => item.textContent!);
    expect(held.length).toBeGreaterThan(0);
    for (const name of held) {
      expect(screen.getByRole("button", { name }).parentElement!.className.split(" ")).toContain(`@min-[${goesFrom}]:flex`);
    }
  });
});
