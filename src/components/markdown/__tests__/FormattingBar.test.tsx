import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import FormattingBar from "../FormattingBar";

describe("FormattingBar", () => {
  it("keeps text style and headings in the bar and offers the later groups again under More formatting", () => {
    const onAction = vi.fn();
    render(<FormattingBar onAction={onAction} />);
    for (const name of ["Bold", "Italic", "Strikethrough", "Heading 1", "Heading 2"]) {
      expect(screen.getByRole("button", { name }).className).not.toContain("hidden");
    }
    for (const name of ["Link", "Image", "Code", "Table", "Blockquote"]) {
      expect(screen.getByRole("button", { name }).className).toContain("hidden @xl:inline-flex");
    }
    const more = screen.getByRole("button", { name: "More formatting" });
    expect(more.parentElement?.className).toContain("@xl:hidden");
    fireEvent.click(more);
    fireEvent.click(screen.getByRole("menuitem", { name: "Table" }));
    expect(onAction).toHaveBeenCalledWith(expect.objectContaining({ title: "Table" }));
    expect(screen.queryByRole("menu")).toBeNull();
  });
});
