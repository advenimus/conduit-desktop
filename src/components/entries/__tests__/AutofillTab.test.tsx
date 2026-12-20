import { render, screen } from "@testing-library/react";
import { describe, expect, it } from "vitest";
import AutofillTab from "../tabs/AutofillTab";
import { HARDCODED_WEB_DEFAULTS } from "../../../types/entry";

const show = (loginUrlPattern: string | undefined) =>
  render(<AutofillTab config={{ enabled: true, loginUrlPattern }} onChange={() => undefined} globalDefaults={HARDCODED_WEB_DEFAULTS} />);

describe("the login URL pattern field", () => {
  it("says when the pattern is not a valid regular expression", () => {
    show("(");
    expect(screen.getByText("The login URL pattern is not a valid regular expression.")).toBeTruthy();
  });

  it("says when the pattern is too long", () => {
    show("x".repeat(257));
    expect(screen.getByText("The login URL pattern can be at most 256 characters.")).toBeTruthy();
  });

  it("shows no error for a valid pattern or none", () => {
    show("/login|signin");
    expect(screen.queryByText(/login URL pattern (is not|can be)/)).toBeNull();
  });
});
