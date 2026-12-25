import { cleanup, renderHook } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isDialogOpen, subscribeDialogPresence, useDialogPresence } from "../dialogPresence";

afterEach(cleanup);

const marked = () => document.documentElement.hasAttribute("data-cv-dialog-open");

describe("whether a dialog is on screen", () => {
  it("is yes until the last of them has closed", () => {
    const first = renderHook(() => useDialogPresence());
    const second = renderHook(() => useDialogPresence());
    first.unmount();
    expect([isDialogOpen(), marked()]).toEqual([true, true]);
    second.unmount();
    expect([isDialogOpen(), marked()]).toEqual([false, false]);
  });

  it("is told to each listener until it stops listening", () => {
    const stays = vi.fn();
    const leaves = vi.fn();
    const off = subscribeDialogPresence(stays);
    subscribeDialogPresence(leaves)();
    renderHook(() => useDialogPresence()).unmount();
    expect(stays).toHaveBeenCalledTimes(2);
    expect(leaves).not.toHaveBeenCalled();
    off();
  });
});
