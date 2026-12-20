import { render } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import KnowledgeBadge from "../KnowledgeBadge";

describe("the knowledge mark in a tree row", () => {
  it("draws nothing for articles alone: counts belong on the entry and folder pages", () => {
    const { container } = render(<KnowledgeBadge info={{ count: 4, unseen: false }} />);
    expect(container.innerHTML).toBe("");
  });

  it("draws one 6px info dot, no glyph and no number, while an agent edit waits for review", () => {
    const { container } = render(<KnowledgeBadge info={{ count: 4, unseen: true }} />);
    const mark = container.querySelector<HTMLElement>("[data-cv-kb-unseen]")!;
    expect(mark.title).toBe("Agent edits to review");
    expect(mark.textContent).toBe("");
    expect(mark.querySelector("svg")).toBeNull();
    expect(mark.querySelector(".bg-info")!.className).toContain("size-1.5");
  });
});
