import { afterEach, describe, expect, it } from "vitest";
import type { ReactElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { Button, Checkbox, ChoiceCard, ChoiceGroup, IconButton, ListRow, Menu, MenuItem, MenuSeparator, NavList, Radio, RadioGroup, SegmentedControl, Slider, SubTab, SubTabList, Switch, Tabs, Timeline, TimelineItem } from "../..";
import { SELECTED_LINE, SELECTED_OUTLINE } from "./surfaces";

afterEach(cleanup);

const ITEMS = [
  { id: "on", value: "on", label: "Chosen" },
  { id: "off", value: "off", label: "Other" },
];
const nothing = () => {};

const subTabs = (onClose?: () => void) => (
  <SubTabList label="Sessions of this chat">
    <SubTab selected label="Chosen" onSelect={nothing} onClose={onClose} />
    <SubTab selected={false} label="Other" onSelect={nothing} onClose={onClose} />
  </SubTabList>
);

interface Case {
  part: string;
  ui: ReactElement;
  /** The element that carries the selection, from its words. */
  holder: string;
  mark: string;
  /** What the others wear there, if anything. */
  others?: string[];
}

const CASES: readonly Case[] = [
  {
    part: "ListRow",
    holder: "button",
    mark: SELECTED_OUTLINE,
    ui: (
      <>
        <ListRow selected onClick={nothing}>
          Chosen
        </ListRow>
        <ListRow onClick={nothing}>Other</ListRow>
      </>
    ),
  },
  {
    part: "Button, ghost",
    holder: "button",
    mark: SELECTED_OUTLINE,
    ui: (
      <>
        <Button variant="ghost" aria-pressed>
          Chosen
        </Button>
        <Button variant="ghost" aria-pressed={false}>
          Other
        </Button>
      </>
    ),
  },
  { part: "NavList", holder: "button", mark: SELECTED_OUTLINE, ui: <NavList items={ITEMS} value="on" onChange={nothing} /> },
  { part: "Tabs", holder: "[role=tab]", mark: SELECTED_OUTLINE, ui: <Tabs items={ITEMS} value="on" onChange={nothing} /> },
  { part: "Tabs, underline", holder: "[role=tab]", mark: SELECTED_LINE, ui: <Tabs variant="underline" items={ITEMS} value="on" onChange={nothing} /> },
  { part: "SubTab", holder: "[role=tab]", mark: SELECTED_LINE, ui: subTabs() },
  { part: "SubTab that closes", holder: "[role=tab]", mark: SELECTED_LINE, ui: subTabs(nothing) },
  { part: "SegmentedControl", holder: "[role=radio]", mark: SELECTED_OUTLINE, others: ["forced-colors:border-[Canvas]"], ui: <SegmentedControl options={ITEMS} value="on" onChange={nothing} /> },
  {
    part: "ChoiceCard",
    holder: "[role=radio]",
    mark: SELECTED_OUTLINE,
    ui: (
      <ChoiceGroup value="on" onChange={nothing}>
        <ChoiceCard value="on" label="Chosen" />
        <ChoiceCard value="off" label="Other" />
      </ChoiceGroup>
    ),
  },
];

const classesOf = (words: string, holder: string) => screen.getByText(words).closest(holder)?.className.split(" ") ?? [];

describe("in Windows' contrast themes, where every fill is gone", () => {
  it.each(CASES)("$part still shows which one is chosen", ({ ui, holder, mark, others = [] }) => {
    render(ui);
    expect(classesOf("Chosen", holder)).toEqual(expect.arrayContaining(mark.split(" ")));
    expect(classesOf("Other", holder).filter((name) => name.startsWith("forced-colors:"))).toEqual(others);
  });

  it.each([
    { part: "Checkbox", role: "checkbox", ui: <><Checkbox checked onChange={nothing}>On</Checkbox><Checkbox checked={false} onChange={nothing}>Off</Checkbox></> },
    { part: "Radio", role: "radio", ui: <RadioGroup value="on" onChange={nothing}><Radio value="on">On</Radio><Radio value="off">Off</Radio></RadioGroup> },
    { part: "Switch", role: "switch", ui: <><Switch label="On" checked onChange={nothing} /><Switch label="Off" checked={false} onChange={nothing} /></> },
  ])("a $part that is on keeps a fill and a mark, also under the pointer", ({ ui, role }) => {
    render(ui);
    const [on, off] = screen.getAllByRole(role);
    const fill = "forced-colors:bg-[Highlight]";
    expect(on).toHaveClass(fill, "forced-colors:enabled:hover:bg-[Highlight]", "forced-colors:enabled:active:bg-[Highlight]");
    expect(off).not.toHaveClass(fill);
    const mark = (on.querySelector("span") ?? on.nextElementSibling)?.getAttribute("class");
    expect(mark).toMatch(/forced-colors:(?:bg|text)-\[HighlightText\]/);
  });

  it("a slider keeps its track, in two colors of the system's own", () => {
    render(<Slider aria-label="Length" value={16} max={64} onChange={nothing} />);
    expect(screen.getByRole("slider")).toHaveClass(
      "forced-colors:[--slider-done:Highlight]",
      "forced-colors:[--slider-rest:CanvasText]",
      "[&::-webkit-slider-runnable-track]:forced-color-adjust-none",
    );
  });

  it("an icon button that is switched on has the line too", () => {
    render(
      <>
        <IconButton icon="pin" label="Pinned" pressed />
        <IconButton icon="pin" label="Not pinned" pressed={false} />
      </>,
    );
    expect(screen.getByRole("button", { name: "Pinned" })).toHaveClass(...SELECTED_OUTLINE.split(" "));
    expect(screen.getByRole("button", { name: "Not pinned" }).className).not.toContain("forced-colors:");
  });

  it("a list option that has the keyboard shows it by the ring of focus-fill, on top of the line of the chosen one", () => {
    render(
      <ListRow role="option" selected onClick={nothing}>
        Chosen
      </ListRow>,
    );
    expect(screen.getByRole("option")).toHaveClass("focus-fill", ...SELECTED_OUTLINE.split(" "));
  });

  it("a menu outlines the item under the pointer or the keyboard, and thinner the one whose side menu is open", () => {
    render(
      <Menu aria-label="Chat actions">
        <MenuItem onSelect={nothing}>Rename</MenuItem>
      </Menu>,
    );
    expect(screen.getByRole("menuitem")).toHaveClass(
      "forced-colors:focus:outline-2",
      "forced-colors:focus:outline-[Highlight]",
      "forced-colors:aria-expanded:not-focus:outline-1",
      "forced-colors:aria-expanded:not-focus:outline-[Highlight]",
    );
  });

  it("a line that is drawn as a fill stays: between the groups of a menu, and from ring to ring in a timeline", () => {
    render(
      <>
        <Menu aria-label="Chat actions">
          <MenuItem onSelect={nothing}>Rename</MenuItem>
          <MenuSeparator />
          <MenuItem onSelect={nothing}>Delete</MenuItem>
        </Menu>
        <Timeline>
          <TimelineItem time="2m ago">Listed entries</TimelineItem>
          <TimelineItem time="11m ago">Ran a command</TimelineItem>
        </Timeline>
      </>,
    );
    expect(screen.getByRole("separator")).toHaveClass("forced-colors:bg-[CanvasText]");
    expect(screen.getAllByRole("listitem")[0]).toHaveClass("not-last:after:forced-colors:bg-[CanvasText]");
  });
});
