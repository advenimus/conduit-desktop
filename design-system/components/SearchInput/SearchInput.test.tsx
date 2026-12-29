import { describe, it, expect, vi, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { SearchInput } from "../..";
import { pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("SearchInput", () => {
  it("shows a Clear search button only when not empty and clears and refocuses", () => {
    function Harness() {
      const [value, setValue] = useState("");
      return <SearchInput aria-label="Search entries" placeholder="Search entries..." value={value} onChange={setValue} />;
    }
    render(<Harness />);
    const input = screen.getByRole("textbox", { name: "Search entries" });
    expect(screen.queryByRole("button", { name: "Clear search" })).toBeNull();
    fireEvent.change(input, { target: { value: "web" } });
    fireEvent.click(screen.getByRole("button", { name: "Clear search" }));
    expect(input).toHaveValue("");
    expect(document.activeElement).toBe(input);
  });
});

describe("SearchInput disabled", () => {
  it("looks disabled as a whole and its clear button cannot be pressed", () => {
    const onChange = vi.fn();
    render(<SearchInput aria-label="Search entries" value="web" onChange={onChange} disabled />);
    const input = screen.getByRole("textbox", { name: "Search entries" });
    expect(input).toBeDisabled();
    expect(input).toHaveClass("disabled:text-ink-muted");
    expect(input.parentElement).toHaveClass("has-[input:disabled]:bg-well", "has-[input:disabled]:border-line");
    const clear = screen.getByRole("button", { name: "Clear search" });
    expect(clear).toBeDisabled();
    fireEvent.click(clear);
    expect(onChange).not.toHaveBeenCalled();
  });
});

describe("SearchInput focus ring", () => {
  it("the search field shows focus on its wrapper; its bare input draws no ring of its own", () => {
    render(<SearchInput aria-label="Search entries" value="" onChange={() => {}} />);
    const input = screen.getByRole("textbox", { name: "Search entries" });
    expect(input).toHaveAttribute("data-bare");
    expect(pageFocusLook(input)).toBe("none");
    expect(input.parentElement).toHaveClass("has-[input:focus]:outline-2", "has-[input:focus]:outline-(--c-focus)");
  });

  it("is red at rest and while focused when marked invalid", () => {
    render(<SearchInput aria-label="Search entries" aria-invalid value="" onChange={() => {}} />);
    const wrapper = screen.getByRole("textbox").parentElement;
    expect(wrapper).toHaveClass("border-danger", "has-[input:focus]:outline-danger");
    expect(wrapper).not.toHaveClass("border-edge", "has-[input:focus]:outline-(--c-focus)");
  });

  it("leaves the focus to its wrapper in forced colors too, where outline-hidden draws a box at all times", () => {
    render(<SearchInput aria-label="Search entries" value="" onChange={() => {}} />);
    expect(screen.getByRole("textbox")).toHaveClass("outline-hidden", "forced-colors:outline-0");
  });

  it("never removes the outline with outline-none", () => {
    const { container } = render(<SearchInput aria-label="Three" value="x" onChange={() => {}} />);
    expect(container.querySelector(".outline-none")).toBeNull();
  });
});
