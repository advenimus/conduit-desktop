import { describe, it, expect, afterEach } from "vitest";
import { createRef } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { PasswordInput } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("PasswordInput", () => {
  it("toggles visibility with Show password / Hide password", () => {
    render(<PasswordInput aria-label="Password" value="secret" onChange={() => {}} />);
    const input = screen.getByLabelText("Password");
    expect(input).toHaveAttribute("type", "password");
    fireEvent.click(screen.getByRole("button", { name: "Show password" }));
    expect(input).toHaveAttribute("type", "text");
    fireEvent.click(screen.getByRole("button", { name: "Hide password" }));
    expect(input).toHaveAttribute("type", "password");
  });
});

describe("PasswordInput looks", () => {
  it("is a TextInput underneath: same ref, ring, red edge and room for the eye", () => {
    const ref = createRef<HTMLInputElement>();
    render(<PasswordInput ref={ref} aria-label="Password" invalid />);
    const input = screen.getByLabelText("Password");
    expect(ref.current).toBe(input);
    expect(input).toHaveAttribute("aria-invalid", "true");
    expect(input).toHaveClass("border-danger", "pl-2.5", "pr-8");
    expect(ownFocusLook(input)).toBe("inside");
    expect(pageFocusLook(input)).toBe("inside");
  });
});

describe("PasswordInput disabled", () => {
  it("cannot be shown while disabled", () => {
    render(<PasswordInput aria-label="Password" value="secret" onChange={() => {}} disabled />);
    const eye = screen.getByRole("button", { name: "Show password" });
    expect(eye).toBeDisabled();
    fireEvent.click(eye);
    expect(screen.getByLabelText("Password")).toHaveAttribute("type", "password");
  });
});
