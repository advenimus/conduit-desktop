import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { Disclosure } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("Disclosure", () => {
  it("is a closed one-line row with no box, and opens its content in a well", () => {
    const onOpenChange = vi.fn();
    render(
      <Disclosure label="run_command" meta="Done" onOpenChange={onOpenChange}>
        Output
      </Disclosure>,
    );
    const row = screen.getByRole("button", { name: /run_command/ });
    expect(row).toHaveAttribute("aria-expanded", "false");
    expect(classes(row).some((c) => /^(border|bg-)/.test(c))).toBe(false);
    expect(screen.queryByText("Output")).toBeNull();
    fireEvent.click(row);
    expect(onOpenChange).toHaveBeenCalledWith(true);
    expect(row).toHaveAttribute("aria-expanded", "true");
    const panel = screen.getByText("Output");
    expect(classes(panel)).toEqual(expect.arrayContaining(["bg-well", "rounded-md"]));
    expect(row).toHaveAttribute("aria-controls", panel.id);
  });

  it("shows the focus ring inside the row, on its own and under the page's rules", () => {
    render(<Disclosure label="run_command">Output</Disclosure>);
    const row = screen.getByRole("button");
    expect(ownFocusLook(row)).toBe("inside");
    expect(pageFocusLook(row)).toBe("inside");
  });

  it("is as high as the rows it sits with", () => {
    render(<Disclosure label="Runs">Output</Disclosure>);
    expect(classes(screen.getByRole("button"))).toContain("h-row");
  });

  it("flush opens its content on the page, without the well", () => {
    render(
      <Disclosure label="Also applies" flush defaultOpen>
        Rows
      </Disclosure>,
    );
    const panel = screen.getByText("Rows");
    expect(classes(panel).some((c) => c === "bg-well" || c.startsWith("p-") || c === "rounded-md")).toBe(false);
  });

  it("follows a controlled open value", () => {
    const { rerender } = render(
      <Disclosure label="read_file" open={false}>
        Lines
      </Disclosure>,
    );
    fireEvent.click(screen.getByRole("button"));
    expect(screen.queryByText("Lines")).toBeNull();
    rerender(
      <Disclosure label="read_file" open>
        Lines
      </Disclosure>,
    );
    expect(screen.getByText("Lines")).toBeInTheDocument();
  });

  it("shows summary lines under the row, open or closed, above the panel", () => {
    render(
      <Disclosure label="ls -la" summary={<span>run_command</span>}>
        Output
      </Disclosure>,
    );
    const summary = screen.getByText("run_command");
    expect(classes(summary.parentElement)).toEqual(expect.arrayContaining(["text-meta", "text-ink-muted", "pl-6"]));
    fireEvent.click(screen.getByRole("button", { name: /ls -la/ }));
    expect(summary.parentElement!.compareDocumentPosition(screen.getByText("Output")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("keepMounted keeps the closed panel in the DOM, hidden", () => {
    render(
      <Disclosure label="read_file" keepMounted>
        Lines
      </Disclosure>,
    );
    const panel = screen.getByText("Lines");
    expect(panel).not.toBeVisible();
    expect(screen.getByRole("button")).toHaveAttribute("aria-controls", panel.id);
    fireEvent.click(screen.getByRole("button"));
    expect(panel).toBeVisible();
  });
});
