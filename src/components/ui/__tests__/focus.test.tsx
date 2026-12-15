import { describe, it, expect, afterEach } from "vitest";
import fs from "node:fs";
import path from "node:path";
import { render, screen, cleanup } from "@testing-library/react";
import {
  Button,
  Checkbox,
  ChoiceCard,
  ChoiceGroup,
  IconButton,
  ListRow,
  Radio,
  RadioGroup,
  SearchInput,
  SegmentedControl,
  Select,
  Switch,
  Tabs,
  TextInput,
} from "..";

afterEach(cleanup);

interface FocusRule {
  selectors: string[];
  offset: string;
  outline: string;
}

// The global focus rules (spec 2.7) as base.css declares them, so the test follows the stylesheet.
function focusRules(): FocusRule[] {
  const css = fs.readFileSync(path.resolve(__dirname, "../../../styles/base.css"), "utf8");
  const rules = [...css.matchAll(/:where\(([^{]+?)\):focus-visible\s*\{([^}]*)\}/g)];
  return rules.map(([, list, body]) => ({
    selectors: splitTopLevel(list),
    offset: /outline-offset:\s*([^;]+);/.exec(body)?.[1].trim() ?? "",
    outline: /outline:\s*([^;]+);/.exec(body)?.[1].trim() ?? "",
  }));
}

function splitTopLevel(list: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of list) {
    if (ch === "(" || ch === "[") depth += 1;
    if (ch === ")" || ch === "]") depth -= 1;
    if (ch === "," && depth === 0) {
      out.push(current.trim());
      current = "";
    } else {
      current += ch;
    }
  }
  if (current.trim()) out.push(current.trim());
  return out;
}

function matchingRules(el: Element): FocusRule[] {
  return focusRules().filter((rule) => rule.selectors.some((sel) => el.matches(sel)));
}

// All rules have zero specificity, so the last rule that matches wins.
function focusOffset(el: Element): string | null {
  const matching = matchingRules(el).filter((rule) => rule.offset !== "");
  return matching.length > 0 ? matching[matching.length - 1].offset : null;
}

/** The outline the last matching rule sets: "none" when focus shows as a fill instead. */
function focusOutline(el: Element): string | null {
  const matching = matchingRules(el).filter((rule) => rule.outline !== "");
  return matching.length > 0 ? matching[matching.length - 1].outline : null;
}

describe("focus ring offsets (spec 2.7)", () => {
  it("reads both focus rules from base.css", () => {
    expect(focusRules().map((r) => r.offset)).toEqual(["-1px", "2px", ""]);
  });

  it("menu items and list options show focus as the neutral fill, never the accent ring", () => {
    render(
      <>
        <div role="menu">
          <button type="button" role="menuitem" tabIndex={-1}>Rename</button>
          <button type="button" role="menuitemradio" aria-checked tabIndex={-1}>Ask for changes</button>
          <button type="button" role="menuitemcheckbox" aria-checked={false} tabIndex={-1}>Pin</button>
        </div>
        <div role="listbox" aria-label="Vaults">
          <ListRow role="option" onClick={() => {}}>Personal</ListRow>
        </div>
      </>,
    );
    const items = [...screen.getAllByRole("menuitem"), screen.getByRole("menuitemradio"), screen.getByRole("menuitemcheckbox"), screen.getByRole("option")];
    for (const el of items) expect([el.textContent, focusOutline(el)]).toEqual([el.textContent, "none"]);
    const fill = focusRules().find((r) => r.outline === "none");
    expect(fill?.selectors).toEqual(['[role^="menuitem"]', '[role="option"]']);
  });

  it("text buttons get the 2px outside ring", () => {
    render(<Button>Save</Button>);
    const button = screen.getByRole("button", { name: "Save" });
    expect(button).toHaveAttribute("data-cv-text-button");
    expect(focusOffset(button)).toBe("2px");
  });

  it("checkboxes and radios get the 2px outside ring", () => {
    render(
      <>
        <Checkbox checked={false} onChange={() => {}}>
          Remember
        </Checkbox>
        <RadioGroup aria-label="Style" value="a" onChange={() => {}}>
          <Radio value="a">Custom</Radio>
        </RadioGroup>
      </>,
    );
    expect(focusOffset(screen.getByRole("checkbox"))).toBe("2px");
    expect(focusOffset(screen.getByRole("radio"))).toBe("2px");
  });

  it("choice cards get the 2px outside ring: an inset ring would lie exactly on the checked card's accent border", () => {
    render(
      <ChoiceGroup aria-label="Pack" value="x" onChange={() => {}}>
        <ChoiceCard value="x" label="Checked" />
        <ChoiceCard value="y" label="Other" />
      </ChoiceGroup>,
    );
    for (const card of screen.getAllByRole("radio")) expect(focusOffset(card)).toBe("2px");
    // The group keeps 3px of room (2px offset + 1px ring), so a scrolling parent cannot clip the ring.
    expect(screen.getByRole("radiogroup").className).toContain("p-[3px]");
  });

  it("every other focusable primitive keeps the inset ring", () => {
    render(
      <>
        <IconButton icon="close" label="Close" />
        <TextInput aria-label="Name" />
        <Select aria-label="Pick">
          <option>One</option>
        </Select>
        <Switch checked={false} onChange={() => {}} label="Toggle" />
        <Tabs aria-label="Views" items={[{ value: "a", label: "A" }]} value="a" onChange={() => {}} />
        <SegmentedControl aria-label="Mode" options={[{ value: "dark", label: "Dark" }]} value="dark" onChange={() => {}} />
        <ListRow onClick={() => {}}>Row</ListRow>
      </>,
    );
    const inset = [
      screen.getByRole("button", { name: "Close" }),
      screen.getByRole("textbox", { name: "Name" }),
      screen.getByRole("combobox", { name: "Pick" }),
      screen.getByRole("switch"),
      screen.getByRole("tab"),
      screen.getByRole("radio"),
      screen.getByRole("button", { name: "Row" }),
    ];
    for (const el of inset) expect([el.outerHTML.slice(0, 60), focusOffset(el)]).toEqual([el.outerHTML.slice(0, 60), "-1px"]);
  });

  it("the search field shows focus on its wrapper; its bare input draws no ring of its own", () => {
    render(<SearchInput aria-label="Search entries" value="" onChange={() => {}} />);
    const input = screen.getByRole("textbox", { name: "Search entries" });
    expect(input).toHaveAttribute("data-bare");
    expect(focusOffset(input)).toBeNull();
    expect(input.parentElement?.className).toContain("focus-within:outline-(--c-focus)");
  });

  it("the ring appears at once: no primitive animates outline-color", () => {
    // Tailwind v4's transition-colors includes outline-color, so a new ring would fade in from the text color.
    const { container } = render(
      <>
        <Button>One</Button>
        <IconButton icon="plus" label="Add" />
        <Switch checked={false} onChange={() => {}} label="Toggle" />
      </>,
    );
    for (const el of Array.from(container.querySelectorAll("button"))) {
      expect(el.className).not.toContain("transition-colors");
      expect(el.className).toContain("transition-[color,background-color,border-color]");
    }
  });

  it("no primitive removes the outline with outline-none", () => {
    const { container } = render(
      <>
        <Button>One</Button>
        <IconButton icon="plus" label="Add" />
        <TextInput aria-label="Two" />
        <SearchInput aria-label="Three" value="x" onChange={() => {}} />
        <ListRow onClick={() => {}}>Four</ListRow>
      </>,
    );
    expect(container.querySelector(".outline-none")).toBeNull();
  });
});
