import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import TextBlock from "../TextBlock";

describe("text block", () => {
  it("renders markdown text with the code token colors", () => {
    render(<TextBlock content="Use `npm test`" />);
    const prose = screen.getByText("npm test").closest(".prose") as HTMLElement;
    expect(prose.className).toContain("prose-pre:bg-code");
    expect(prose.className).toContain("prose-code:text-link");
    expect(prose.className).not.toMatch(/conduit|border-stroke|bg-well/);
  });
});
