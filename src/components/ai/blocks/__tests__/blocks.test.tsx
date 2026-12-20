import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import TextBlock from "../TextBlock";
import MarkdownRenderer from "../../../markdown/MarkdownRenderer";

const INLINE_CODE_LOOK = [
  "prose-code:before:content-none",
  "prose-code:after:content-none",
  "[&_:not(pre)>code]:bg-code",
  "[&_:not(pre)>code]:rounded",
];

describe("text block", () => {
  it("renders markdown text with the theme's token colors", () => {
    render(<TextBlock content="Use `npm test`" />);
    const prose = screen.getByText("npm test").closest(".prose") as HTMLElement;
    expect(prose.className).not.toMatch(/conduit|border-stroke|bg-well/);
  });

  it("shows inline code on a soft code background, without backticks around it", () => {
    render(<TextBlock content="Use `npm test`" />);
    const prose = screen.getByText("npm test").closest(".prose") as HTMLElement;
    for (const cls of INLINE_CODE_LOOK) expect(prose.className.split(" ")).toContain(cls);
    expect(prose.className).not.toContain("prose-code:text-link");
  });

  it("draws table rules in the app's hairline colour, not the typography plugin's grey", () => {
    render(<TextBlock content="Use `npm test`" />);
    const prose = screen.getByText("npm test").closest(".prose") as HTMLElement;
    for (const part of ["thead", "tr", "th", "td"]) expect(prose.className.split(" ")).toContain(`prose-${part}:border-divider`);
  });
});

describe("markdown renderer", () => {
  it("shows inline code the same way as chat replies", () => {
    render(<MarkdownRenderer content="Use `npm test`" />);
    const prose = screen.getByText("npm test").closest(".prose") as HTMLElement;
    for (const cls of INLINE_CODE_LOOK) expect(prose.className.split(" ")).toContain(cls);
  });
});
