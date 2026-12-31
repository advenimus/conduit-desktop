import { createRef } from "react";
import { cleanup, render } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EntryChip, IconChip } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("IconChip", () => {
  it("is a quiet 24px drawing that screen readers skip, and takes ref, hooks and a place", () => {
    const ref = createRef<HTMLSpanElement>();
    render(<IconChip ref={ref} icon="lock" className="mb-3" data-cv-hook="x" />);
    expect(ref.current).toHaveAttribute("aria-hidden", "true");
    expect(ref.current).toHaveAttribute("data-cv-hook", "x");
    expect(ref.current).toHaveClass("size-11", "mb-3");
    const drawing = ref.current!.querySelector("svg");
    expect(drawing).toHaveAttribute("width", "24");
    expect(classes(drawing)).toContain("text-ink-muted");
  });

  it("has the box of an entry's large chip", () => {
    const { container } = render(
      <>
        <IconChip icon="lock" />
        <EntryChip size="lg" type="ssh" />
      </>,
    );
    const [plain, entry] = [...container.querySelectorAll(".size-11")];
    expect(classes(plain).sort()).toEqual(classes(entry).sort());
  });
});
