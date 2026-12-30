import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import EngineLogo from "../EngineLogo";

describe("EngineLogo", () => {
  it.each(["claude-code", "codex"] as const)("keeps the %s logo at its size beside text that runs long", (type) => {
    const { container } = render(<EngineLogo type={type} size={13} className="text-ink" />);
    const svg = container.querySelector("svg")!;
    expect(svg.getAttribute("class")).toContain("shrink-0");
    expect(svg.getAttribute("class")).toContain("text-ink");
    expect(svg.getAttribute("width")).toBe("13");
  });
});
