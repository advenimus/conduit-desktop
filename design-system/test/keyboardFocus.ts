import { vi } from "vitest";

/** Runs `act` as if the keyboard had put the focus where it is, or the pointer. The browser tells them apart by :focus-visible; jsdom does not. */
export function withFocusFrom(source: "keyboard" | "pointer", act: () => void): void {
  const matches = HTMLElement.prototype.matches;
  const mock = vi.spyOn(HTMLElement.prototype, "matches").mockImplementation(function (this: HTMLElement, css: string) {
    return css === ":focus-visible" ? source === "keyboard" && this === document.activeElement : matches.call(this, css);
  });
  try {
    act();
  } finally {
    mock.mockRestore();
  }
}
