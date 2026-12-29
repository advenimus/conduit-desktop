import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import TextBlock from "../TextBlock";
import MarkdownRenderer from "../../../markdown/MarkdownRenderer";

const INLINE_CODE_LOOK = [
  "prose-code:before:content-none",
  "prose-code:after:content-none",
  "[&_:not(pre)>code]:bg-well",
  "[&_:not(pre)>code]:rounded",
];

describe("text block", () => {
  // Typography's classes look up to the page's root for every element, each time a long chat comes back on the screen.
  it("takes its look from prose.css and not from Typography's classes", () => {
    render(<TextBlock content="Use `npm test`" />);
    const text = screen.getByText("npm test").closest(".cv-prose") as HTMLElement;
    expect(text.className).not.toMatch(/(^|[\s:])prose/);
    expect(text).toHaveClass("text-body", "text-ink");
    expect(text).not.toHaveAttribute("data-quiet");
  });

  it("is muted when quiet", () => {
    render(<TextBlock content="Use `npm test`" quiet />);
    const text = screen.getByText("npm test").closest(".cv-prose") as HTMLElement;
    expect(text).toHaveClass("text-ink-muted");
    expect(text).toHaveAttribute("data-quiet");
  });

  it("keeps a short table cell whole, lets a long one wrap, and lines up numbers but not names", () => {
    const note = "Waits on the database until the index is built";
    render(<TextBlock content={`| Server | Up | Note |\n| --- | --- | --- |\n| \`web-01\` | 96 days | ${note} |`} />);
    const cell = (name: string) => screen.getByRole("cell", { name }).className.split(" ");
    expect(screen.getByRole("columnheader", { name: "Server" })).toHaveClass("whitespace-nowrap");
    expect(cell("web-01")).toEqual(["whitespace-nowrap"]);
    expect(cell("96 days")).toEqual(["whitespace-nowrap", "tabular-nums"]);
    expect(cell(note)).toEqual(["min-w-40"]);
  });
});

describe("markdown renderer", () => {
  it("shows inline code the same way as chat replies", () => {
    render(<MarkdownRenderer content="Use `npm test`" />);
    const prose = screen.getByText("npm test").closest(".prose") as HTMLElement;
    for (const cls of INLINE_CODE_LOOK) expect(prose.className.split(" ")).toContain(cls);
  });
});
