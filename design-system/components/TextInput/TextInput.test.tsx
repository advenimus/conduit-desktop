import { describe, it, expect, afterEach, vi } from "vitest";
import { createRef } from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { PasswordInput, TextInput } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("TextInput", () => {
  it("is 32px with 13px text and an explicit font size", () => {
    render(<TextInput aria-label="Host" />);
    expect(screen.getByRole("textbox")).toHaveClass("h-control", "text-body", "pl-2.5", "pr-2.5");
  });

  it("sm is 26px for a name changed in place: tighter sides, the same letters, and no size attribute", () => {
    render(<TextInput aria-label="Tab name" size="sm" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveClass("h-control-sm", "text-body", "pl-1.5", "pr-1.5");
    expect(input).not.toHaveClass("h-control");
    expect(input).not.toHaveAttribute("size");
  });

  it("sm keeps the words clear of what sits inside it", () => {
    render(<TextInput aria-label="Tab name" size="sm" leading={<svg />} trailing={<svg />} />);
    expect(screen.getByRole("textbox")).toHaveClass("pl-7", "pr-7");
  });

  it("lg is 36px with 15px letters, for the one value a dialog is about", () => {
    render(<TextInput aria-label="Generated password" size="lg" />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveClass("h-control-lg", "text-dialog", "pl-3", "pr-3");
    expect(input).not.toHaveClass("text-body");
    expect(input).not.toHaveAttribute("size");
  });

  it.each([
    ["sm", "pr-14", "pr-20.5"],
    ["md", "pr-15.5", "pr-22"],
    ["lg", "pr-16", "pr-22.5"],
  ] as const)("%s keeps the words clear of two or three buttons", (size, two, three) => {
    const errors = vi.spyOn(console, "error").mockImplementation(() => {});
    const button = (name: string) => <button type="button">{name}</button>;
    const { rerender } = render(<TextInput aria-label="Password" size={size} trailing={[button("Show"), button("Copy")]} />);
    const ends = () => screen.getByRole("textbox").className.split(" ").filter((name) => name.startsWith("pr-"));
    expect(ends()).toEqual([two]);
    rerender(<TextInput aria-label="Password" size={size} trailing={[button("Show"), button("New"), button("Copy")]} />);
    expect(ends()).toEqual([three]);
    expect(screen.getAllByRole("button").map((el) => el.textContent)).toEqual(["Show", "New", "Copy"]);
    expect(errors).not.toHaveBeenCalled();
    errors.mockRestore();
  });

  it("a list of one is one action", () => {
    render(<TextInput aria-label="Password" trailing={[<button key="copy" type="button">Copy</button>, false]} />);
    expect(screen.getByRole("textbox")).toHaveClass("pr-8");
    expect(screen.getByRole("button")).toBeInTheDocument();
  });

  it("mono is the code font, and never an attribute", () => {
    render(
      <>
        <TextInput aria-label="Command" mono />
        <TextInput aria-label="Name" />
        <PasswordInput aria-label="Setup key" value="" onChange={() => {}} mono />
      </>,
    );
    expect(screen.getByLabelText("Command")).toHaveClass("font-mono", "text-body");
    expect(screen.getByLabelText("Command")).not.toHaveAttribute("mono");
    expect(screen.getByLabelText("Name")).not.toHaveClass("font-mono");
    expect(screen.getByLabelText("Setup key")).toHaveClass("font-mono");
  });

  it("invalid sets aria-invalid and the danger border", () => {
    render(<TextInput aria-label="Host" invalid />);
    const input = screen.getByRole("textbox");
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input.className).toContain("border-danger");
    expect(input.className).not.toContain("border-edge");
  });

  it("forwards ref and pads for the leading and trailing slots", () => {
    const ref = createRef<HTMLInputElement>();
    render(<TextInput ref={ref} aria-label="Host" leading={<svg data-testid="lead" />} trailing={<svg data-testid="trail" />} />);
    const input = screen.getByRole("textbox");
    expect(ref.current).toBe(input);
    expect(input.className).toContain("pl-8");
    expect(input.className).toContain("pr-8");
    expect(screen.getByTestId("lead")).toBeInTheDocument();
    expect(screen.getByTestId("trail")).toBeInTheDocument();
  });
});

describe("TextInput for a time", () => {
  it("draws a quiet clock over the browser's own button, which keeps the pointer and its focus ring", () => {
    const { container } = render(<TextInput aria-label="Time" type="time" />);
    const input = screen.getByLabelText("Time");
    expect(container.querySelector("svg")).toHaveClass("pointer-events-none", "text-ink-muted", "right-2");
    expect(input).toHaveClass("pr-1.5", "[&::-webkit-calendar-picker-indicator]:size-5", "[&::-webkit-calendar-picker-indicator]:bg-none", "[&::-webkit-calendar-picker-indicator]:outline-focus");
    expect(input.className).not.toMatch(/picker-indicator\]:(opacity|hidden|outline-none)/);
  });

  it("gives its place to a trailing action", () => {
    const { container } = render(<TextInput aria-label="Time" type="time" trailing={<svg data-testid="own" />} />);
    expect(container.querySelectorAll("svg")).toHaveLength(1);
    expect(screen.getByTestId("own")).toBeInTheDocument();
  });

  it("no other field gets one", () => {
    const { container } = render(<TextInput aria-label="Host" />);
    expect(container.querySelector("svg")).toBeNull();
    expect(screen.getByRole("textbox").className).not.toContain("picker-indicator");
  });
});

describe("TextInput focus ring", () => {
  it("keeps the inset ring", () => {
    render(<TextInput aria-label="Name" />);
    const control = screen.getByRole("textbox");
    expect(ownFocusLook(control)).toBe("inside");
    expect(pageFocusLook(control)).toBe("inside");
  });

  it("an invalid field keeps the danger color while it is being fixed", () => {
    render(<TextInput aria-label="Name" invalid />);
    const input = screen.getByRole("textbox");
    expect(ownFocusLook(input)).toBe("inside");
    expect(input).toHaveClass("focus-visible:outline-danger");
  });

  it("never removes the outline with outline-none", () => {
    const { container } = render(<TextInput aria-label="Two" />);
    expect(container.querySelector(".outline-none")).toBeNull();
  });
});
