/**
 * While an agent drives a session, the window keeps the user's keys, clicks and paste away from the
 * session view. Events the app itself sends to the view (the agent's input to a VNC screen) pass.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import WatchOnlyGuard, { WATCHED_EVENTS, stopsUserEvent } from "../WatchOnlyGuard";

const byUser = (type: string, target: EventTarget | null = null) => ({ isTrusted: true, type, target });

describe("stopsUserEvent", () => {
  it("stops the user's own events while watching, and nothing otherwise", () => {
    expect(stopsUserEvent(byUser("keydown"), true)).toBe(true);
    expect(stopsUserEvent({ ...byUser("keydown"), isTrusted: false }, true)).toBe(false);
    expect(stopsUserEvent(byUser("keydown"), false)).toBe(false);
  });

  it("stops the wheel where it would reach the remote screen, and lets it scroll a terminal", () => {
    expect(stopsUserEvent(byUser("wheel"), true)).toBe(true);
    expect(stopsUserEvent(byUser("wheel"), true, true)).toBe(false);
  });

  it("lets Shift with Page Up or Page Down scroll a terminal, and no other key", () => {
    const key = (name: string, more = {}) => ({ ...byUser("keydown"), key: name, shiftKey: true, ...more });
    expect(stopsUserEvent(key("PageUp"), true, true)).toBe(false);
    expect(stopsUserEvent(key("PageDown"), true, true)).toBe(false);
    expect(stopsUserEvent(key("PageUp"), true)).toBe(true);
    for (const other of [key("PageUp", { shiftKey: false }), key("PageUp", { ctrlKey: true }), key("PageUp", { altKey: true }), key("PageUp", { metaKey: true }), key("ArrowUp")]) {
      expect(stopsUserEvent(other, true, true)).toBe(true);
    }
  });

  it("lets a terminal's scrollbar be dragged, and nothing else be pressed", () => {
    const host = document.createElement("div");
    host.innerHTML = '<div class="xterm"><div class="screen"></div><div class="scrollbar"><div class="slider"></div></div></div>';
    const slider = host.querySelector(".slider");
    for (const type of ["pointerdown", "pointermove", "pointerup"]) {
      expect(stopsUserEvent(byUser(type, slider), true, true)).toBe(false);
      expect(stopsUserEvent(byUser(type, slider), true)).toBe(true);
      expect(stopsUserEvent(byUser(type, host.querySelector(".screen")), true, true)).toBe(true);
    }
    for (const type of ["keydown", "paste", "mousedown", "click", "drop"]) {
      expect(stopsUserEvent(byUser(type, slider), true, true)).toBe(true);
    }
  });

  it("lets the pointer pass over for a pane line dragged across the view, unless it was pressed in the view", () => {
    expect(stopsUserEvent(byUser("pointermove"), true, false, false)).toBe(false);
    expect(stopsUserEvent(byUser("pointermove"), true, false, true)).toBe(true);
    for (const type of ["mousemove", "pointerdown", "pointerup", "mousedown", "wheel", "keydown"]) {
      expect(stopsUserEvent(byUser(type), true, false, false)).toBe(true);
    }
  });

  it("covers keys, clicks, pointer, wheel, paste, drop and typing", () => {
    for (const type of ["keydown", "keyup", "keypress", "mousedown", "mouseup", "click", "dblclick", "contextmenu",
      "mousemove", "pointerdown", "pointermove", "pointerup", "wheel", "paste", "drop", "beforeinput", "compositionstart"]) {
      expect(WATCHED_EVENTS).toContain(type);
    }
  });
});

describe("WatchOnlyGuard", () => {
  function setup(watchOnly: boolean) {
    const onKey = vi.fn();
    const onMouse = vi.fn();
    const view = render(
      <WatchOnlyGuard watchOnly={watchOnly}>
        <div data-testid="view" tabIndex={0} onKeyDown={onKey} onMouseDown={onMouse} />
      </WatchOnlyGuard>,
    );
    return { onKey, onMouse, view };
  }

  it("lets the app's own events reach the view while watching", () => {
    const { onKey, onMouse, view } = setup(true);
    const target = view.getByTestId("view");
    target.dispatchEvent(new KeyboardEvent("keydown", { key: "a", bubbles: true }));
    target.dispatchEvent(new MouseEvent("mousedown", { bubbles: true }));
    expect(onKey).toHaveBeenCalledOnce();
    expect(onMouse).toHaveBeenCalledOnce();
  });

  it("marks the view as watched while an agent drives, and not after", () => {
    const { view } = setup(true);
    expect(view.container.querySelector("[data-cv-watch-only]")).not.toBeNull();
    view.rerender(<WatchOnlyGuard watchOnly={false}><div /></WatchOnlyGuard>);
    expect(view.container.querySelector("[data-cv-watch-only]")).toBeNull();
  });
});
