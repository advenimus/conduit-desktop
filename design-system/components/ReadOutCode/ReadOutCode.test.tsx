import { createRef } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ReadOutCode } from "../..";

afterEach(cleanup);

describe("ReadOutCode", () => {
  it("is large mono in a well that one click selects, with ref and data-* on the code and className on the box", () => {
    const ref = createRef<HTMLDivElement>();
    const { container } = render(
      <ReadOutCode ref={ref} data-testid="code" className="mt-3">
        K7QM 3XTD
      </ReadOutCode>,
    );
    const code = screen.getByTestId("code");
    expect(ref.current).toBe(code);
    expect(code).toHaveTextContent(/^K7QM 3XTD$/);
    expect(code).toHaveClass("select-all", "bg-well", "font-mono", "text-title", "text-center", "px-4");
    expect(container.firstElementChild).toHaveClass("mt-3");
    expect(code).not.toHaveClass("mt-3");
  });

  it("keeps the action out of the selected code, with the same room on both sides", () => {
    render(
      <ReadOutCode data-testid="code" action={<button type="button">Copy</button>}>
        K7QM 3XTD
      </ReadOutCode>,
    );
    const code = screen.getByTestId("code");
    expect(code).not.toContainElement(screen.getByRole("button", { name: "Copy" }));
    expect(code).toHaveClass("px-10");
    expect(code).not.toHaveClass("px-4");
  });
});
