import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Card } from "../..";

afterEach(cleanup);

describe("Card", () => {
  it("is a sheet: a thin line, a faint shadow, a 10px radius and 16px padding, never a well", () => {
    render(<Card>Inside</Card>);
    const cls = screen.getByText("Inside").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["rounded-lg", "border", "border-sheet-line", "bg-sheet", "shadow-raised", "p-4"]));
    expect(cls).not.toContain("bg-well");
  });

  it("inset gives rows 4px, or leaves all the space to the content, and tells rows which surface they lie on", () => {
    render(
      <>
        <Card inset="rows">Rows</Card>
        <Card inset="none">Own space</Card>
      </>,
    );
    const classesOf = (words: string) => screen.getByText(words).className.split(" ");
    expect(classesOf("Rows")).toEqual(expect.arrayContaining(["p-1", "[--row-surface:var(--c-sheet)]"]));
    expect(classesOf("Rows")).not.toContain("p-4");
    expect(classesOf("Own space").filter((name) => /^p-/.test(name))).toEqual([]);
    expect(screen.getByText("Rows")).not.toHaveAttribute("inset");
  });
});
