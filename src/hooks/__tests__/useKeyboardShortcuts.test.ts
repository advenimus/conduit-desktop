import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { renderHook } from "@testing-library/react";
import { useKeyboardShortcuts } from "../useKeyboardShortcuts";

const EVENTS = ["conduit:next-tab", "conduit:prev-tab", "conduit:split-right", "conduit:split-down", "conduit:delete-selected", "conduit:home", "conduit:new-entry", "conduit:close-tab"];
const heard = new Map<string, ReturnType<typeof vi.fn<() => void>>>();

function press(init: KeyboardEventInit, target: EventTarget = document.body) {
  const event = new KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init });
  target.dispatchEvent(event);
  return event;
}

beforeEach(() => {
  for (const name of EVENTS) {
    const fn = vi.fn<() => void>();
    heard.set(name, fn);
    document.addEventListener(name, fn);
  }
  renderHook(() => useKeyboardShortcuts());
});

afterEach(() => {
  for (const [name, fn] of heard) document.removeEventListener(name, fn);
  heard.clear();
  document.body.innerHTML = "";
});

const count = (name: string) => heard.get(name)!.mock.calls.length;

describe("the keys only the window handles", () => {
  it("moves between tabs with Ctrl+Tab and Ctrl+Shift+Tab", () => {
    const next = press({ key: "Tab", ctrlKey: true });
    press({ key: "Tab", ctrlKey: true, shiftKey: true });
    expect(count("conduit:next-tab")).toBe(1);
    expect(count("conduit:prev-tab")).toBe(1);
    expect(next.defaultPrevented).toBe(true);
  });

  it("leaves Cmd+Tab to the system", () => {
    press({ key: "Tab", metaKey: true });
    expect(count("conduit:next-tab")).toBe(0);
  });

  it("splits with Cmd or Ctrl and the backslash", () => {
    press({ key: "\\", metaKey: true });
    press({ key: "\\", ctrlKey: true, shiftKey: true });
    expect(count("conduit:split-right")).toBe(1);
    expect(count("conduit:split-down")).toBe(1);
  });

  it("deletes the selected item on Delete and Backspace", () => {
    press({ key: "Delete" });
    press({ key: "Backspace" });
    expect(count("conduit:delete-selected")).toBe(2);
  });
});

describe("keys the menu owns", () => {
  it("are not handled again by the window", () => {
    press({ key: "h", ctrlKey: true, shiftKey: true });
    press({ key: "e", metaKey: true });
    press({ key: "w", metaKey: true });
    expect(count("conduit:home")).toBe(0);
    expect(count("conduit:new-entry")).toBe(0);
    expect(count("conduit:close-tab")).toBe(0);
  });
});

describe("while typing", () => {
  it("still moves between tabs and splits, because those keys carry Ctrl or Cmd", () => {
    const box = document.body.appendChild(document.createElement("textarea"));
    press({ key: "Tab", ctrlKey: true }, box);
    press({ key: "\\", metaKey: true }, box);
    expect(count("conduit:next-tab")).toBe(1);
    expect(count("conduit:split-right")).toBe(1);
  });

  it("leaves Delete and Backspace to the text field", () => {
    for (const tag of ["input", "textarea"]) {
      const field = document.body.appendChild(document.createElement(tag));
      press({ key: "Delete" }, field);
      press({ key: "Backspace" }, field);
    }
    const editable = document.body.appendChild(document.createElement("div"));
    Object.defineProperty(editable, "isContentEditable", { value: true });
    press({ key: "Backspace" }, editable);
    expect(count("conduit:delete-selected")).toBe(0);
  });
});

describe("inside a session", () => {
  it("passes every key to the session", () => {
    const session = document.body.appendChild(document.createElement("div"));
    session.setAttribute("data-session-keyboard", "");
    const inner = session.appendChild(document.createElement("span"));
    press({ key: "Tab", ctrlKey: true }, inner);
    press({ key: "Delete" }, inner);
    expect(count("conduit:next-tab")).toBe(0);
    expect(count("conduit:delete-selected")).toBe(0);
  });
});
