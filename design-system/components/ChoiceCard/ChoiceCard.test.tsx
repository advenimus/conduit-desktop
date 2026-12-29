import { describe, it, expect, afterEach } from "vitest";
import { useState } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ChoiceCard, ChoiceGroup } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

function ControlledChoices() {
  const [value, setValue] = useState("lucide");
  return (
    <ChoiceGroup aria-label="Icon pack" value={value} onChange={setValue} columns={3}>
      <ChoiceCard value="lucide" label="Lucide" description="Clean line icons · ISC" />
      <ChoiceCard value="hugeicons" label="Hugeicons" />
      <ChoiceCard value="tabler" label="Tabler (Classic)" />
    </ChoiceGroup>
  );
}

describe("ChoiceGroup and ChoiceCard", () => {
  it("is a radiogroup whose cards are radios with data-cv-choice and roving focus", () => {
    render(<ControlledChoices />);
    const group = screen.getByRole("radiogroup", { name: "Icon pack" });
    expect(group.className).toContain("grid-cols-3");
    const first = screen.getByRole("radio", { name: /Lucide/ });
    expect(first).toHaveAttribute("data-cv-choice", "lucide");
    expect(first).toHaveAttribute("aria-checked", "true");
    expect(first).toHaveAttribute("tabindex", "0");
    // The chosen card says so, so the quiet words and the line in it get darker.
    expect(first).toHaveAttribute("data-selected");
    expect(screen.getByRole("radio", { name: /Hugeicons/ })).not.toHaveAttribute("data-selected");

    first.focus();
    fireEvent.keyDown(first, { key: "ArrowDown" });
    const hugeicons = screen.getByRole("radio", { name: /Hugeicons/ });
    expect(hugeicons).toHaveAttribute("aria-checked", "true");
    expect(document.activeElement).toBe(hugeicons);
    fireEvent.keyDown(hugeicons, { key: "ArrowUp" });
    expect(first).toHaveAttribute("aria-checked", "true");
    fireEvent.keyDown(first, { key: "ArrowLeft" });
    expect(screen.getByRole("radio", { name: /Tabler/ })).toHaveAttribute("aria-checked", "true");
    fireEvent.click(hugeicons);
    expect(hugeicons).toHaveAttribute("aria-checked", "true");
  });
});

describe("ChoiceCard selection", () => {
  it("is neutral: a stronger line and a check after the label, never the accent", () => {
    render(
      <ChoiceGroup value="modern" onChange={() => {}} aria-label="Scheme">
        <ChoiceCard value="modern" label="Modern" />
        <ChoiceCard value="slate" label="Slate" />
      </ChoiceGroup>,
    );
    const checked = screen.getByRole("radio", { name: "Modern" });
    expect(classes(checked)).toContain("border-ink-muted");
    expect(classes(checked).some((c) => /accent|selected/.test(c))).toBe(false);
    expect(checked.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("radio", { name: "Slate" }).querySelector("svg")).toBeNull();
  });
});

describe("ChoiceCard words", () => {
  it("the description does not end in one lonely word", () => {
    render(
      <ChoiceGroup aria-label="Icons" value="a" onChange={() => {}}>
        <ChoiceCard value="a" label="Tabler" description="Clean line icons" />
      </ChoiceGroup>,
    );
    expect(screen.getByText("Clean line icons")).toHaveClass("text-pretty");
  });
});

describe("ChoiceCard focus ring", () => {
  it("cards get the 2px outside ring: an inset ring would lie exactly on the checked card's border", () => {
    render(
      <ChoiceGroup aria-label="Pack" value="x" onChange={() => {}}>
        <ChoiceCard value="x" label="Checked" />
        <ChoiceCard value="y" label="Other" />
      </ChoiceGroup>,
    );
    for (const card of screen.getAllByRole("radio")) {
      expect(ownFocusLook(card)).toBe("outside");
      expect(pageFocusLook(card)).toBe("outside");
    }
    // The group keeps 3px of room (1px offset + 2px ring), so a scrolling parent cannot clip the ring.
    expect(screen.getByRole("radiogroup").className).toContain("p-0.75");
    // The same 3px comes off at the sides, so the cards line up with the label above them.
    expect(screen.getByRole("radiogroup").className).toContain("-mx-0.75");
  });
});
