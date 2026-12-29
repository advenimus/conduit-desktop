import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { FloatingBox } from "../..";
import { FLOATING } from "../shared/surfaces";

afterEach(cleanup);

describe("FloatingBox", () => {
  it("is the box of a menu, with no space or place of its own", () => {
    render(<FloatingBox>Menu</FloatingBox>);
    expect(screen.getByText("Menu").className).toBe(FLOATING);
  });

  it("takes what a div takes, and className places it", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <FloatingBox ref={ref} className="absolute bottom-3" data-cv-hook="x" style={{ left: 4 }}>
        Menu
      </FloatingBox>,
    );
    expect(ref.current).toHaveClass("absolute", "bottom-3", "shadow-overlay");
    expect(ref.current).toHaveAttribute("data-cv-hook", "x");
    expect(ref.current?.style.left).toBe("4px");
  });
});
