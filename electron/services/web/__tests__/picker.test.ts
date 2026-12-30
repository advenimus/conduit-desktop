// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { buildCancelPickerScript, buildSelectorPickerScript } from "../picker.js";

const KEY_BLUE = "#0f67f5";

const run = <T>(script: string): T => window.eval(script) as T;

/** jsdom drops a long style string whole, so the test keeps what the script writes as it wrote it. */
function keepStylesAsWritten(): void {
  const create: (tag: string) => HTMLElement = document.createElement.bind(document);
  const withPlainStyle = (tag: string) => Object.defineProperty(create(tag), "style", { value: {} });
  vi.spyOn(document, "createElement").mockImplementation(withPlainStyle as typeof document.createElement);
}

const declarations = (element: HTMLElement) =>
  Object.fromEntries(element.style.cssText.split(";").filter(Boolean).map((rule) => rule.split(":") as [string, string]));

beforeEach(keepStylesAsWritten);
afterEach(() => {
  run(buildCancelPickerScript());
  vi.restoreAllMocks();
  document.body.innerHTML = "";
});

describe("the highlighter for picking a field on a web page", () => {
  it("outlines and names the element under the pointer in Conduit's key blue, with white words", () => {
    document.body.innerHTML = '<input id="user" type="text">';
    void run(buildSelectorPickerScript());
    document.getElementById("user")!.dispatchEvent(new MouseEvent("mouseover", { bubbles: true }));

    const overlay = document.getElementById("__conduit-picker-overlay")!;
    expect(declarations(overlay).border).toBe(`2px solid ${KEY_BLUE}`);
    expect(declarations(overlay).background).toBe(`${KEY_BLUE}1a`);

    const label = overlay.firstElementChild as HTMLElement;
    expect(label.textContent).toBe("input[type=text]");
    expect(declarations(label)).toMatchObject({ background: KEY_BLUE, color: "white" });
  });
});
