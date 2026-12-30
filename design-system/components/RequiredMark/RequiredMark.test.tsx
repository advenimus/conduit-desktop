import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { FormField, TextInput } from "../..";

afterEach(cleanup);

describe("FormField required marker", () => {
  it("marks a required field with one red asterisk after the label text, hidden from screen readers", () => {
    render(
      <FormField label="Name" required>
        <TextInput />
      </FormField>,
    );
    const mark = document.querySelector("[data-cv-required]") as HTMLElement;
    expect(mark.textContent).toBe("*");
    expect(mark.className).toContain("text-danger");
    expect(mark.getAttribute("aria-hidden")).toBe("true");
    expect(mark.previousSibling?.textContent).toBe("Name");
    expect(screen.getByLabelText(/Name/)).toBeTruthy();
  });

  it("draws no marker on an optional field", () => {
    render(
      <FormField label="Notes">
        <TextInput />
      </FormField>,
    );
    expect(document.querySelector("[data-cv-required]")).toBeNull();
  });
});
