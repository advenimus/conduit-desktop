import { describe, it, expect, afterEach } from "vitest";
import { createRef } from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { Textarea } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("Textarea", () => {
  it("passes ref, rows and className to the native textarea and starts its words where TextInput does", () => {
    const ref = createRef<HTMLTextAreaElement>();
    render(<Textarea ref={ref} aria-label="Notes" rows={4} className="mt-3" />);
    const box = screen.getByRole("textbox", { name: "Notes" });
    expect(ref.current).toBe(box);
    expect(box).toHaveAttribute("rows", "4");
    expect(box).toHaveClass("mt-3", "px-2.5", "text-body");
    expect(box).not.toHaveClass("font-mono");
  });

  it("mono is the code font, in the box and bare", () => {
    render(
      <>
        <Textarea aria-label="Public key" mono />
        <Textarea aria-label="Notes" mono bare />
      </>,
    );
    for (const box of screen.getAllByRole("textbox")) {
      expect(box).toHaveClass("font-mono", "text-body");
      expect(box).not.toHaveAttribute("mono");
    }
  });

  it("invalid sets aria-invalid and the danger border", () => {
    render(<Textarea aria-label="Notes" invalid />);
    const box = screen.getByRole("textbox");
    expect(box).toHaveAttribute("aria-invalid", "true");
    expect(box).toHaveClass("border-danger", "focus-visible:outline-danger");
    expect(box).not.toHaveClass("border-edge");
  });

  it("cannot be dragged taller while disabled", () => {
    render(<Textarea aria-label="Notes" disabled />);
    expect(screen.getByRole("textbox")).toHaveClass("resize-y", "disabled:resize-none");
  });

  it("bare is only the words: no box, edge, grip or ring", () => {
    render(<Textarea aria-label="Message" bare rows={2} />);
    const box = screen.getByRole("textbox", { name: "Message" });
    expect(box).toHaveClass("bg-transparent", "resize-none", "outline-hidden", "text-body");
    expect(box.className).not.toMatch(/(^| )(border|rounded|min-h|bg-input|resize-y)|webkit-resizer/);
    expect(ownFocusLook(box)).toBe("none");
    expect(box).toHaveAttribute("rows", "2");
    expect(box).not.toHaveAttribute("bare");
  });

  it("bare can be dragged taller when it asks, with the same grip and least height as the boxed one", () => {
    render(
      <>
        <Textarea aria-label="Notes" bare resizable />
        <Textarea aria-label="Boxed" />
        <Textarea aria-label="Fixed" resizable={false} />
      </>,
    );
    const [notes, boxed, fixed] = screen.getAllByRole("textbox").map((el) => el.className.split(" "));
    const drag = (names: readonly string[]) => names.filter((name) => /resize|min-h/.test(name));
    expect(drag(notes)).toEqual(drag(boxed));
    expect(drag(notes)).toEqual(expect.arrayContaining(["min-h-22", "resize-y", "disabled:resize-none"]));
    expect(notes).not.toContain("resize-none");
    expect(notes).not.toContain("border");
    expect(drag(fixed)).toEqual(["resize-none"]);
    expect(screen.getByLabelText("Notes")).not.toHaveAttribute("resizable");
  });

  it("keeps the words clear of one, two or three buttons, as a TextInput does", () => {
    const button = (name: string) => <button key={name} type="button">{name}</button>;
    const { rerender } = render(<Textarea aria-label="Key" trailing={button("Copy")} />);
    const sides = () => screen.getByRole("textbox").className.split(" ").filter((name) => /^p[xlr]-/.test(name));
    expect(sides()).toEqual(["pl-2.5", "pr-8"]);
    rerender(<Textarea aria-label="Key" trailing={[button("Show"), false, button("Copy")]} />);
    expect(sides()).toEqual(["pl-2.5", "pr-15.5"]);
    rerender(<Textarea aria-label="Key" trailing={[button("Make"), button("Show"), button("Copy")]} />);
    expect(sides()).toEqual(["pl-2.5", "pr-22"]);
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["Make", "Show", "Copy"]);
    expect(screen.getByRole("button", { name: "Make" }).parentElement).toHaveClass("absolute", "top-1", "right-1");
    rerender(<Textarea aria-label="Key" bare trailing={button("Copy")} />);
    expect(sides()).toEqual(["pl-3", "pr-8"]);
  });

  it("keeps the focus when its button comes and goes", () => {
    const { rerender } = render(<Textarea aria-label="Key" trailing={false} />);
    const box = screen.getByRole("textbox");
    expect(box).toHaveClass("px-2.5");
    box.focus();
    rerender(<Textarea aria-label="Key" trailing={<button type="button">Copy</button>} />);
    expect(screen.getByRole("textbox")).toBe(box);
    expect(box).toHaveFocus();
  });

  it("keeps the inset focus ring", () => {
    render(<Textarea aria-label="Notes" />);
    const box = screen.getByRole("textbox");
    expect(ownFocusLook(box)).toBe("inside");
    expect(pageFocusLook(box)).toBe("inside");
  });
});
