import { describe, expect, it } from "vitest";
import { shortcutLabel, withShortcut } from "../shortcutLabel";

describe("shortcut labels", () => {
  it("uses Cmd and its symbols on a Mac", () => {
    expect(shortcutLabel({ key: "e" }, true)).toBe("⌘E");
    expect(shortcutLabel({ key: "n", shift: true }, true)).toBe("⌘⇧N");
    expect(shortcutLabel({ key: "," }, true)).toBe("⌘,");
  });

  it("uses Ctrl and written keys elsewhere", () => {
    expect(shortcutLabel({ key: "e" }, false)).toBe("Ctrl+E");
    expect(shortcutLabel({ key: "n", shift: true }, false)).toBe("Ctrl+Shift+N");
    expect(shortcutLabel({ key: "," }, false)).toBe("Ctrl+,");
  });

  it("names Alt and the arrow keys", () => {
    expect(shortcutLabel({ key: "Down", alt: true }, true)).toBe("⌘⌥↓");
    expect(shortcutLabel({ key: "Up", alt: true }, false)).toBe("Ctrl+Alt+Up");
  });

  it("puts the shortcut in brackets after the name", () => {
    expect(withShortcut("New entry", { key: "e" }, true)).toBe("New entry (⌘E)");
    expect(withShortcut("Hide vaults", { key: "b" }, false)).toBe("Hide vaults (Ctrl+B)");
  });
});
