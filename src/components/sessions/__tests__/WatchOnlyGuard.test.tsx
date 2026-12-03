/**
 * While an agent drives a session, the window keeps the user's keys, clicks and paste away from the
 * session view. Events the app itself sends to the view (the agent's input to a VNC screen) pass.
 */
import { describe, expect, it, vi } from "vitest";
import { render } from "@testing-library/react";
import WatchOnlyGuard, { WATCHED_EVENTS, stopsUserEvent } from "../WatchOnlyGuard";

describe("stopsUserEvent", () => {
  it("stops the user's own events while watching, and nothing otherwise", () => {
    expect(stopsUserEvent({ isTrusted: true }, true)).toBe(true);
    expect(stopsUserEvent({ isTrusted: false }, true)).toBe(false);
    expect(stopsUserEvent({ isTrusted: true }, false)).toBe(false);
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
