import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { InlineNote } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("InlineNote", () => {
  it("is one line with no box: an optional icon, muted text and a trailing action", () => {
    const { container } = render(
      <InlineNote icon="notes" action={<button type="button">Review</button>}>
        Saved a memory
      </InlineNote>,
    );
    const root = container.firstElementChild!;
    expect(classes(root)).toEqual(expect.arrayContaining(["text-ink-muted", "min-h-7"]));
    expect(classes(root).some((c) => /^(border|rounded|bg-)/.test(c))).toBe(false);
    expect(root.querySelector("svg")?.getAttribute("width")).toBe("16");
    expect(root.lastElementChild).toContainElement(screen.getByRole("button", { name: "Review" }));
  });

  it("tone colors the icon only, emphasis lifts the text, and sm is a 24px meta line", () => {
    const { container } = render(
      <>
        <InlineNote icon="alertCircle" tone="danger" emphasis="strong">
          The agent stopped
        </InlineNote>
        <InlineNote icon="notes" size="sm">
          3 memories
        </InlineNote>
      </>,
    );
    const [error, small] = [...container.children];
    expect(classes(error.querySelector("svg"))).toContain("text-danger");
    expect(classes(error)).toContain("text-ink-secondary");
    expect(classes(error)).not.toContain("text-danger");
    expect(classes(small)).toEqual(expect.arrayContaining(["min-h-6", "text-meta", "text-ink-muted"]));
    expect(classes(small)).not.toContain("min-h-7");
    expect(classes(small.querySelector("svg")).some((c) => c.startsWith("text-"))).toBe(false);
  });

  it("keeps the action on the first line too, in a box as high as one line", () => {
    const { rerender } = render(<InlineNote action={<button type="button">Close tip</button>}>Rewind from More</InlineNote>);
    const box = () => screen.getByRole("button", { name: "Close tip" }).parentElement;
    expect(classes(box())).toEqual(expect.arrayContaining(["self-start", "items-center", "min-h-7", "[&>button]:-my-px"]));
    rerender(
      <InlineNote size="sm" action={<button type="button">Close tip</button>}>
        Rewind from More
      </InlineNote>,
    );
    expect(classes(box())).toEqual(expect.arrayContaining(["min-h-6", "[&>button]:-my-px"]));
  });

  it("lets the action drop under the words, where they start, before it squeezes them", () => {
    const { container } = render(
      <InlineNote icon="notes" action={<button type="button">Show hidden part</button>}>
        You went back to an earlier message
      </InlineNote>,
    );
    const words = screen.getByText("You went back to an earlier message");
    const line = words.parentElement!;
    expect(classes(words)).toEqual(expect.arrayContaining(["min-w-0", "grow", "shrink", "basis-[calc-size(max-content,min(size,10rem))]"]));
    expect(classes(line)).toEqual(expect.arrayContaining(["min-w-0", "flex-1", "flex-wrap"]));
    expect(line).toContainElement(screen.getByRole("button", { name: "Show hidden part" }));
    expect(line).not.toContainElement(container.querySelector("svg"));
  });

  it("keeps the drawing on the first line when the words wrap", () => {
    const { container, rerender } = render(<InlineNote icon="notes">Saved a memory</InlineNote>);
    const drawing = () => container.querySelector("svg")!.parentElement;
    expect(classes(drawing())).toEqual(expect.arrayContaining(["self-start", "h-7"]));
    expect(classes(screen.getByText("Saved a memory"))).toContain("py-1");
    rerender(
      <InlineNote icon="notes" size="sm">
        Saved a memory
      </InlineNote>,
    );
    expect(classes(drawing())).toContain("h-6");
  });
});
