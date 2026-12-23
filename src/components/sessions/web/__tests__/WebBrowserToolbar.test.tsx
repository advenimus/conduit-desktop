import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import WebBrowserToolbar from "../WebBrowserToolbar";

afterEach(cleanup);

it("turns a plain element around the autofill icon while it fills, and stands still for reduced motion", () => {
  render(
    <WebBrowserToolbar
      sessionId="s1"
      entryId="e1"
      url="https://example.test"
      isLoading={false}
      canGoBack={false}
      canGoForward={false}
      isSecure
      autofillEnabled
      autofillStatus="filling"
      onAutofill={vi.fn()}
      onStartPicker={vi.fn()}
    />,
  );
  const button = screen.getByRole("button", { name: "Autofill" });
  const turning = button.querySelector(".animate-spin");
  expect(turning).toBeInstanceOf(HTMLElement);
  expect(turning).toHaveClass("motion-reduce:animate-none");
  expect(button.className).not.toContain("animate-spin");
});
