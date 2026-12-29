import type { ReactElement } from "react";
import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import { EntryChip, type EntryChipType } from "@conduit/design-system";
import { COLOR_SCHEMES } from "../../../../design-system/schemes";
import { compileIndexCss } from "../../../styles/__tests__/appCss";
import type { EntryType } from "../../../types/entry";
import EntryTypeChip, { type ChipEntry } from "../EntryTypeChip";
import { getEntryIcon } from "../entryIcons";

afterEach(cleanup);

const entry = (entry_type: EntryType, over: Partial<ChipEntry> = {}): ChipEntry => ({ entry_type, credential_type: null, icon: null, color: null, ...over });

function svgOf(element: ReactElement): SVGSVGElement {
  const svg = render(element).container.querySelector("svg");
  if (!svg) throw new Error("No drawing");
  return svg;
}

describe("EntryTypeChip", () => {
  it.each<[string, ChipEntry, EntryChipType]>([
    ["ssh", entry("ssh"), "ssh"],
    ["rdp", entry("rdp"), "rdp"],
    ["vnc", entry("vnc"), "vnc"],
    ["web", entry("web"), "web"],
    ["login", entry("credential", { credential_type: "generic" }), "credential"],
    ["SSH key", entry("credential", { credential_type: "ssh_key" }), "sshkey"],
    ["document", entry("document"), "document"],
    ["command", entry("command"), "command"],
  ])("draws a %s as the design system's chip of that type", (_name, given, type) => {
    const ours = svgOf(<EntryTypeChip entry={given} />);
    const theirs = svgOf(<EntryChip type={type} />);
    expect(ours.innerHTML).toBe(theirs.innerHTML);
    expect(ours.getAttribute("class")).toBe(theirs.getAttribute("class"));
  });

  it("keeps the RD gateway's own drawing and color", () => {
    const Gateway = getEntryIcon("credential", false, null, "rd_gateway");
    const svg = svgOf(<EntryTypeChip entry={entry("credential", { credential_type: "rd_gateway" })} />);
    expect(svg.innerHTML).toBe(svgOf(<Gateway />).innerHTML);
    expect(svg.getAttribute("class")).toContain("text-entry-rdp");
  });

  it("shows the icon and the color a person set on the entry", () => {
    const Cloud = getEntryIcon("ssh", false, "IconCloud");
    const svg = svgOf(<EntryTypeChip entry={entry("ssh", { icon: "IconCloud", color: "#db2777" })} />);
    expect(svg.innerHTML).toBe(svgOf(<Cloud />).innerHTML);
    expect(svg.innerHTML).not.toBe(svgOf(<EntryChip type="ssh" />).innerHTML);
    expect(svg).toHaveStyle({ color: "#db2777" });
  });

  it("draws an entry of a type this version does not know, in quiet gray", () => {
    expect(svgOf(<EntryTypeChip entry={entry("telnet" as EntryType)} />).getAttribute("class")).toContain("text-ink-muted");
  });

  it("says Connected while a session of the entry is open, and nothing otherwise", () => {
    const { container, rerender } = render(<EntryTypeChip entry={entry("ssh")} />);
    expect(screen.queryByTitle("Connected")).toBeNull();
    expect(container.querySelector("[data-live]")).toBeNull();
    rerender(<EntryTypeChip entry={entry("ssh")} live />);
    expect(screen.getByRole("img", { name: "Connected" })).toBeInTheDocument();
    expect(container.querySelector("[data-live]")).not.toBeNull();
  });

  it("passes the size on", () => {
    const { container } = render(<EntryTypeChip entry={entry("ssh")} size="sm" />);
    expect(container.querySelector(".size-chip")).not.toBeNull();
  });
});

/** The chip's color as a browser works it out: with the app's stylesheet on the page, not just what the chip was given. */
describe("a color and an icon a person chose for an entry", () => {
  const sheet = document.createElement("style");
  const themes = COLOR_SCHEMES.flatMap(({ id }) => (["light", "dark"] as const).map((mode) => [id, mode] as const));

  // jsdom reads no nested or conditional rules, so it gets every plain rule that sets a color.
  beforeAll(async () => {
    const plain: string[] = [];
    (await compileIndexCss()).walkRules((rule) => {
      for (let up = rule.parent; up && up.type !== "root"; up = up.parent) if (up.type !== "atrule" || (up as { name?: string }).name !== "layer") return;
      const colors = rule.nodes.filter((node) => node.type === "decl" && node.prop === "color");
      if (colors.length > 0) plain.push(`${rule.selector} { ${colors.join("; ")} }`);
    });
    sheet.textContent = plain.join("\n");
  }, 60_000);

  afterEach(() => {
    sheet.remove();
    document.documentElement.removeAttribute("data-scheme");
    document.documentElement.className = "";
  });

  it.each(themes)("stay in %s %s", (scheme, mode) => {
    document.head.append(sheet);
    document.documentElement.dataset.scheme = scheme;
    document.documentElement.className = mode;
    const Cloud = getEntryIcon("ssh", false, "IconCloud");
    const chosen = svgOf(<EntryTypeChip entry={entry("ssh", { icon: "IconCloud", color: "#db2777" })} />);
    const usual = svgOf(<EntryTypeChip entry={entry("ssh")} />);
    expect(chosen.innerHTML).toBe(svgOf(<Cloud />).innerHTML);
    expect(getComputedStyle(chosen).color).toBe("rgb(219, 39, 119)");
    expect(getComputedStyle(usual).color).toContain("--color-entry-ssh");
  });
});
