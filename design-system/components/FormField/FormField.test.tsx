import { describe, it, expect, afterEach } from "vitest";
import { createRef } from "react";
import { render, screen, cleanup } from "@testing-library/react";
import { FormField, PasswordInput, SearchInput, Select, TextInput, Textarea } from "../..";

afterEach(cleanup);

// What ui-forms.mjs fillLabeledInPage does: the label whose first span equals the text, then its control.
function harnessControl(labelText: string): Element | null {
  const label = [...document.querySelectorAll("label")].find((l) => (l.querySelector("span")?.textContent ?? "").trim() === labelText);
  return label?.querySelector("input, textarea, select") ?? null;
}

describe("FormField", () => {
  it("nests the control inside the label after a first span that holds the label text", () => {
    render(
      <FormField label="Master password" description="At least 12 characters" error="Too short">
        <PasswordInput value="" onChange={() => {}} placeholder="Enter master password" />
      </FormField>,
    );
    const input = harnessControl("Master password");
    expect(input).toBe(screen.getByPlaceholderText("Enter master password"));
    expect(input?.closest("label")?.firstElementChild?.tagName).toBe("SPAN");
    const error = document.querySelector("[data-cv-error]");
    expect(error?.tagName).toBe("P");
    expect(error).toHaveTextContent("Too short");
    expect(screen.getByText("At least 12 characters")).toBeInTheDocument();
  });

  it("keeps the description and the error out of the label: they describe the control instead of naming it", () => {
    render(
      <FormField label="Host" description="A name or an IP address" error="Enter a host">
        <TextInput value="" onChange={() => {}} aria-describedby="extra" />
      </FormField>,
    );
    const input = screen.getByRole("textbox", { name: "Host" });
    expect(input).toHaveAttribute("aria-invalid", "true");
    const describedBy = (input.getAttribute("aria-describedby") ?? "").split(" ");
    expect(describedBy[0]).toBe("extra");
    expect(describedBy.slice(1).map((id) => document.getElementById(id)?.textContent)).toEqual(["A name or an IP address", "Enter a host"]);
    expect(document.querySelector("label [data-cv-error], label p")).toBeNull();
    expect(document.querySelector("[data-cv-error]")?.tagName).toBe("P");
  });

  it("sets no aria-invalid or aria-describedby when there is nothing to describe", () => {
    render(
      <FormField label="Host">
        <TextInput value="" onChange={() => {}} />
      </FormField>,
    );
    const input = screen.getByRole("textbox", { name: "Host" });
    expect(input).not.toHaveAttribute("aria-invalid");
    expect(input).not.toHaveAttribute("aria-describedby");
  });

  it("forwards ref, className and data-* hooks to its root", () => {
    const ref = createRef<HTMLDivElement>();
    render(
      <FormField ref={ref} label="Vault name" className="col-span-2" data-cv-vault-name="">
        <TextInput value="" onChange={() => {}} />
      </FormField>,
    );
    expect(ref.current).toBe(document.querySelector("[data-cv-vault-name]"));
    expect(ref.current?.className).toContain("col-span-2");
    expect(ref.current?.contains(screen.getByRole("textbox", { name: "Vault name" }))).toBe(true);
  });

  it("works with Select and Textarea as the control", () => {
    render(
      <>
        <FormField label="Engine">
          <Select value="a" onChange={() => {}}>
            <option value="a">A</option>
          </Select>
        </FormField>
        <FormField label="Notes">
          <Textarea value="" onChange={() => {}} />
        </FormField>
      </>,
    );
    expect(harnessControl("Engine")?.tagName).toBe("SELECT");
    expect(harnessControl("Notes")?.tagName).toBe("TEXTAREA");
  });
});

describe("FormField words", () => {
  it("neither the description nor the error ends in one lonely word", () => {
    render(
      <FormField label="Port" description="SSH usually uses 22" error="Enter a number from 1 to 65535">
        <TextInput />
      </FormField>,
    );
    for (const words of ["SSH usually uses 22", "Enter a number from 1 to 65535"]) expect(screen.getByText(words)).toHaveClass("text-pretty");
  });
});

describe("FormField error edge", () => {
  const fields = [
    { part: "TextInput", field: <TextInput />, edged: (control: HTMLElement) => control },
    { part: "PasswordInput", field: <PasswordInput />, edged: (control: HTMLElement) => control },
    { part: "SearchInput", field: <SearchInput value="" onChange={() => {}} />, edged: (control: HTMLElement) => control.parentElement! },
    { part: "Select", field: <Select />, edged: (control: HTMLElement) => control },
    { part: "Textarea", field: <Textarea />, edged: (control: HTMLElement) => control },
  ];

  it.each(fields)("turns the edge of a $part red without an invalid prop", ({ field, edged }) => {
    render(
      <FormField label="Host" error="Enter a host">
        {field}
      </FormField>,
    );
    const box = edged(screen.getByLabelText("Host"));
    expect(box).toHaveClass("border-danger");
    expect(box).not.toHaveClass("border-edge");
  });

  it.each(fields)("leaves the edge of a $part plain without an error", ({ field, edged }) => {
    render(<FormField label="Host">{field}</FormField>);
    const box = edged(screen.getByLabelText("Host"));
    expect(box).toHaveClass("border-edge");
    expect(box).not.toHaveClass("border-danger");
  });
});

describe("FormField name", () => {
  it("names the field by its label alone, not by a button inside it", () => {
    render(
      <FormField label="Password" required>
        <PasswordInput />
      </FormField>,
    );
    expect(screen.getByRole("button", { name: "Show password" })).toBeInTheDocument();
    expect(document.querySelector("input")).toHaveAccessibleName("Password");
  });

  it("leaves a field with its own name alone, and does not name a plain wrapper", () => {
    render(
      <>
        <FormField label="Host">
          <TextInput aria-label="Server host" />
        </FormField>
        <FormField label="Separator">
          <span data-testid="wrapper">
            <TextInput />
          </span>
        </FormField>
      </>,
    );
    expect(screen.getByRole("textbox", { name: "Server host" })).not.toHaveAttribute("aria-labelledby");
    expect(screen.getByTestId("wrapper")).not.toHaveAttribute("aria-labelledby");
    expect(screen.getByRole("textbox", { name: "Separator" })).toBeInTheDocument();
  });
});
