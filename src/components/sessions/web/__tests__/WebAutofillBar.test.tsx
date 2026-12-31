import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WebAutofillBar from "../WebAutofillBar";

afterEach(cleanup);

it("says which fields were picked, and holds the whole selector in the tooltip", () => {
  const actions = { onSkip: vi.fn(), onFinish: vi.fn(), onSave: vi.fn(), onCancel: vi.fn() };
  render(<WebAutofillBar pickerStep="review" pickedSelectors={{ usernameSelector: "form > input#user", submitSelector: "form > button" }} pickerSaving={false} {...actions} />);
  expect(screen.getByTitle("form > input#user")).toHaveTextContent("Username");
  expect(screen.getByTitle("form > button")).toHaveTextContent("Sign in");
  expect(screen.queryByText("Password")).toBeNull();
  expect(screen.getByRole("button", { name: "Save" })).toBeEnabled();
});
