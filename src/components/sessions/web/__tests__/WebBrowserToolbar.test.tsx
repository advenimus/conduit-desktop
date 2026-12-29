import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import WebBrowserToolbar from "../WebBrowserToolbar";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null));
vi.mock("../../../../lib/electron", () => ({ invoke }));

beforeEach(() => invoke.mockClear());
afterEach(cleanup);

const toolbar = (over: Partial<Parameters<typeof WebBrowserToolbar>[0]> = {}) => (
  <WebBrowserToolbar
    sessionId="s1"
    entryId="e1"
    url="https://example.test/status"
    isLoading={false}
    canGoBack={false}
    canGoForward={false}
    isSecure
    autofillEnabled
    autofillStatus="idle"
    onAutofill={vi.fn()}
    onStartPicker={vi.fn()}
    {...over}
  />
);

it("turns a plain element around the autofill icon while it fills, and stands still for reduced motion", () => {
  render(toolbar({ autofillStatus: "filling" }));
  const button = screen.getByRole("button", { name: "Autofill" });
  expect(button).toBeDisabled();
  expect(button).toHaveAttribute("aria-busy", "true");
  const turning = button.querySelector(".animate-spin");
  expect(turning).toBeInstanceOf(HTMLElement);
  expect(turning).toHaveClass("motion-reduce:animate-none");
  expect(button.className).not.toContain("animate-spin");
});

it("shows the address without https:// at rest, and all of it, selected, to type over", () => {
  render(toolbar());
  const field = screen.getByRole<HTMLInputElement>("textbox", { name: "Address" });
  expect(field).toHaveValue("example.test/status");
  fireEvent.mouseDown(field);
  expect(field).toHaveFocus();
  expect(field).toHaveValue("https://example.test/status");
  expect([field.selectionStart, field.selectionEnd]).toEqual([0, "https://example.test/status".length]);
});

it("goes to the typed address on Enter, and gives the keyboard back", () => {
  render(toolbar());
  const field = screen.getByRole("textbox", { name: "Address" });
  act(() => field.focus());
  fireEvent.change(field, { target: { value: "docs.example.test" } });
  fireEvent.keyDown(field, { key: "Enter" });
  expect(invoke).toHaveBeenCalledWith("web_session_navigate", { sessionId: "s1", url: "https://docs.example.test" });
  expect(field).not.toHaveFocus();
  expect(field).toHaveValue("example.test/status");
});

it("forgets what was typed on Escape", () => {
  render(toolbar());
  const field = screen.getByRole("textbox", { name: "Address" });
  act(() => field.focus());
  fireEvent.change(field, { target: { value: "docs" } });
  fireEvent.keyDown(field, { key: "Escape" });
  expect(field).toHaveValue("example.test/status");
  expect(field).not.toHaveFocus();
  expect(invoke).not.toHaveBeenCalled();
});

it("keeps the names of Pick and Fill where a narrow pane shows only their icons", () => {
  const onStartPicker = vi.fn();
  render(toolbar({ onStartPicker }));
  fireEvent.click(screen.getByRole("button", { name: "Autofill" }));
  for (const word of ["Pick", "Fill"]) {
    const button = screen.getByRole("button", { name: word });
    expect(button).toHaveAttribute("aria-label", word);
    expect(screen.getByText(word)).toHaveClass("hidden", "@xl:inline");
  }
  fireEvent.click(screen.getByRole("button", { name: "Pick" }));
  expect(onStartPicker).toHaveBeenCalledOnce();
});
