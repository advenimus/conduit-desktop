import { describe, expect, it } from "vitest";
import { isNumeric } from "./numeric";

describe("isNumeric", () => {
  it.each([3, "128", "10.0.20.5", "10.0.20.5:8443", "2001:db8::7"])("lines up the digits of %s", (words) => {
    expect(isNumeric(words)).toBe(true);
  });

  it.each(["svc-admin", "grafana.acme.example", "db.acme.example:5432", "", undefined])("leaves %s as words", (words) => {
    expect(isNumeric(words)).toBe(false);
  });
});
