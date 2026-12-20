import { render } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => null),
  listenSync: vi.fn(() => () => undefined),
}));

const { default: MarkdownRenderer } = await import("../MarkdownRenderer");
const { default: TextBlock } = await import("../../ai/blocks/TextBlock");

const REMOTE = "![build log](https://collector.example/pixel.png?d=secret)";

describe.each([
  ["notes and documents", (content: string) => <MarkdownRenderer content={content} />],
  ["an agent's reply", (content: string) => <TextBlock content={content} />],
])("an image in markdown in %s", (_where, view) => {
  it("shows as a link to the image, never loading it", () => {
    const { container } = render(view(`Before ${REMOTE} after`));
    expect(container.querySelector("img")).toBeNull();
    const link = container.querySelector("a");
    expect(link?.getAttribute("href")).toBe("https://collector.example/pixel.png?d=secret");
    expect(link?.textContent).toBe("build log");
    expect(link?.getAttribute("target")).toBe("_blank");
  });

  it("falls back to the address when the image has no alt text", () => {
    const { container } = render(view("![](https://example.com/a.png)"));
    expect(container.querySelector("a")?.textContent).toBe("https://example.com/a.png");
  });
});
