import { useRef } from "react";
import { cleanup, render } from "@testing-library/react";
import { readFileSync } from "node:fs";
import { afterEach, describe, expect, it } from "vitest";
import { Dialog, Popover } from "@conduit/design-system";
import { isDialogOpen } from "../dialogPresence";
import { freezeHolders, isFrozen } from "../native-freeze";

afterEach(cleanup);

const marked = () => document.documentElement.hasAttribute("data-cv-dialog-open");
const settings = (open: boolean) => <Dialog open={open} onClose={() => {}} title="Settings" />;

function OpenPopover() {
  const anchor = useRef<HTMLButtonElement>(null);
  return (
    <>
      <button ref={anchor} type="button">
        Vaults
      </button>
      <Popover anchorRef={anchor} open onClose={() => {}} freeze>
        Menu
      </Popover>
    </>
  );
}

describe("the design system plugged into Conduit", () => {
  it("an open dialog freezes the native web views and counts as an open dialog; closing it releases both", () => {
    const { rerender } = render(settings(false));
    expect([isFrozen(), isDialogOpen(), marked()]).toEqual([false, false, false]);
    rerender(settings(true));
    expect(freezeHolders()).toEqual([expect.objectContaining({ reason: "dialog", label: "Settings" })]);
    expect([isFrozen(), isDialogOpen(), marked()]).toEqual([true, true, true]);
    rerender(settings(false));
    expect([isFrozen(), isDialogOpen(), marked()]).toEqual([false, false, false]);
  });

  it("the mark on the page root stays until the last of two dialogs closes", () => {
    const both = (first: boolean, second: boolean) => (
      <>
        {settings(first)}
        <Dialog open={second} onClose={() => {}} title="Discard changes?" layer="stacked" />
      </>
    );
    const { rerender } = render(both(true, true));
    rerender(both(false, true));
    expect([isDialogOpen(), marked()]).toEqual([true, true]);
    rerender(both(false, false));
    expect([isDialogOpen(), marked()]).toEqual([false, false]);
  });

  it("a popover freezes the native web views without counting as a dialog", () => {
    const { unmount } = render(<OpenPopover />);
    expect(freezeHolders()).toEqual([expect.objectContaining({ reason: "popover" })]);
    expect(isDialogOpen()).toBe(false);
    unmount();
    expect(isFrozen()).toBe(false);
  });
});

describe("every window's entry", () => {
  it.each(["main", "overlay", "picker"])("%s.tsx sets the host before its first render", (name) => {
    const source = readFileSync(`${process.cwd()}/src/${name}.tsx`, "utf8");
    expect(source).toContain("setDesignHost(conduitHost);");
    expect(source.indexOf("setDesignHost(conduitHost);")).toBeLessThan(source.indexOf(".createRoot("));
  });
});
