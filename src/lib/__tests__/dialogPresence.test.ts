import { describe, expect, it, vi } from "vitest";
import { holdDialogOpen, isDialogOpen, subscribeDialogPresence } from "../dialogPresence";

const marked = () => document.documentElement.hasAttribute("data-cv-dialog-open");

describe("whether a dialog is on screen", () => {
  it("is yes until the last of them has closed", () => {
    const closeFirst = holdDialogOpen();
    const closeSecond = holdDialogOpen();
    closeFirst();
    expect([isDialogOpen(), marked()]).toEqual([true, true]);
    closeSecond();
    expect([isDialogOpen(), marked()]).toEqual([false, false]);
  });

  it("is told to each listener until it stops listening", () => {
    const stays = vi.fn();
    const leaves = vi.fn();
    const off = subscribeDialogPresence(stays);
    subscribeDialogPresence(leaves)();
    holdDialogOpen()();
    expect(stays).toHaveBeenCalledTimes(2);
    expect(leaves).not.toHaveBeenCalled();
    off();
  });
});
