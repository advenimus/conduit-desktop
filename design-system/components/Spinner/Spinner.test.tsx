import { describe, it, expect, afterEach } from "vitest";
import { createRef } from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { Spinner } from "../..";

afterEach(cleanup);

describe("Spinner", () => {
  it("is decorative by default and never role=status", () => {
    const { container } = render(<Spinner />);
    const svg = container.querySelector("svg") as SVGElement;
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("[role=status]")).toBeNull();
  });

  it("turns a plain element around the icon, never the svg, and stands still for reduced motion", () => {
    const { container } = render(<Spinner text="Loading..." />);
    const turning = container.querySelector(".animate-spin");
    expect(turning).toBeInstanceOf(HTMLElement);
    expect(turning).toHaveClass("motion-reduce:animate-none");
    expect([...turning!.children].map((child) => child.tagName)).toEqual(["svg"]);
    expect(turning).toHaveTextContent("");
  });

  it("with a label it is an image with that name", () => {
    render(<Spinner label="Loading vault" />);
    expect(screen.getByRole("img", { name: "Loading vault" })).toBeInTheDocument();
  });

  it("with text it renders the text as visible text next to the icon", () => {
    const { container } = render(<Spinner text="Looking for copies..." />);
    expect(screen.getByText("Looking for copies...")).toBeVisible();
    expect(container.textContent).toBe("Looking for copies...");
    expect(container.querySelector("[role=status]")).toBeNull();
  });

  it("forwards ref, className and data-* hooks to one root element, with or without text", () => {
    const iconOnly = createRef<HTMLSpanElement>();
    const withText = createRef<HTMLSpanElement>();
    render(
      <>
        <Spinner ref={iconOnly} className="text-accent" data-cv-busy="icon" />
        <Spinner ref={withText} text="Opening..." data-cv-busy="text" />
      </>,
    );
    expect(iconOnly.current).toBe(document.querySelector('[data-cv-busy="icon"]'));
    expect(iconOnly.current?.className).toContain("text-accent");
    expect(iconOnly.current?.querySelector("svg")).not.toBeNull();
    expect(withText.current).toBe(document.querySelector('[data-cv-busy="text"]'));
    expect(withText.current).toHaveTextContent("Opening...");
  });

  it("small makes its words 12px; otherwise they are as large as the text around them", () => {
    render(
      <>
        <Spinner small text="Loading backups..." />
        <Spinner text="Comparing..." />
      </>,
    );
    expect(screen.getByText("Loading backups...")).toHaveClass("text-meta");
    expect(screen.getByText("Comparing...").className).not.toContain("text-");
  });

  it("renders at 12, 16 or 24", () => {
    const { container } = render(<Spinner size={24} />);
    expect(container.querySelector("svg")).toHaveAttribute("width", "24");
  });
});
