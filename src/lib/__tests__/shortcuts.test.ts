import { describe, expect, it } from "vitest";
import { acceleratorsOf, appMenuTemplate, INITIAL_MENU_STATE } from "../../../electron/services/menu/app-menu";
import { menuAccelerator, SHORTCUTS, shortcutsByGroup, shortcutText } from "../shortcuts";

const menu = () => appMenuTemplate({ mac: true, appName: "Conduit", state: INITIAL_MENU_STATE, send: () => undefined, openHelp: () => undefined, devViewItems: [] });

describe("the shortcut list and the menu", () => {
  it("name the same keys: every key the menu registers is listed, and every listed menu key is registered", () => {
    const registered = acceleratorsOf(menu()).sort();
    const listed = SHORTCUTS.flatMap((s) => menuAccelerator(s) ?? []).sort();
    expect(listed).toEqual(registered);
  });

  it("gives no key to both owners", () => {
    const fromMenu = new Set(SHORTCUTS.filter((s) => s.owner === "menu").map((s) => shortcutText(s, true)));
    for (const own of SHORTCUTS.filter((s) => s.owner === "window")) expect(fromMenu.has(shortcutText(own, true))).toBe(false);
  });

  it("lists no key twice", () => {
    const texts = SHORTCUTS.map((s) => shortcutText(s, true));
    expect(texts.filter((t, i) => texts.indexOf(t) !== i)).toEqual([]);
  });

  it("leaves Escape to the message box, never to the menu", () => {
    const stop = SHORTCUTS.find((s) => s.id === "stop-reply")!;
    expect(stop.owner).toBe("box");
    expect(menuAccelerator(stop)).toBeNull();
  });

  it("keeps Cmd+K free", () => {
    expect(SHORTCUTS.map((s) => shortcutText(s, true))).not.toContain("⌘K");
  });
});

describe("how a shortcut reads", () => {
  it("is Cmd with symbols on a Mac and Ctrl with words elsewhere", () => {
    const quick = SHORTCUTS.find((s) => s.id === "quick-connect")!;
    expect(shortcutText(quick, true)).toBe("⌘⇧K");
    expect(shortcutText(quick, false)).toBe("Ctrl+Shift+K");
    const next = SHORTCUTS.find((s) => s.id === "next-chat")!;
    expect(shortcutText(next, true)).toBe("⌘⌥↓");
  });

  it("is written as is for keys that do not change", () => {
    expect(shortcutText(SHORTCUTS.find((s) => s.id === "next-tab")!, true)).toBe("Ctrl+Tab");
    expect(shortcutText(SHORTCUTS.find((s) => s.id === "help")!, false)).toBe("F1");
  });

  it("groups every shortcut once", () => {
    expect(shortcutsByGroup().flatMap((g) => g.items)).toHaveLength(SHORTCUTS.length);
  });
});
