import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { EntryChip, type EntryChipType } from "../..";
import { ServerIcon } from "../../icons";

afterEach(cleanup);

const svg = (container: HTMLElement) => container.querySelector("svg");
const path = (container: HTMLElement) => svg(container)?.innerHTML;

describe("EntryChip", () => {
  it.each<EntryChipType>(["ssh", "rdp", "vnc", "web", "credential", "sshkey", "document", "command"])("draws %s in its own color", (type) => {
    const { container } = render(<EntryChip type={type} />);
    expect(svg(container)?.getAttribute("class")).toBe(`text-entry-${type}`);
  });

  it("gives no two types the same drawing, since color never works alone", () => {
    const types: readonly EntryChipType[] = ["ssh", "rdp", "vnc", "web", "credential", "sshkey", "document", "command"];
    const drawings = types.map((type) => path(render(<EntryChip type={type} />).container));
    expect(new Set(drawings).size).toBe(types.length);
  });

  it("an icon and a color set on the entry win over the type's", () => {
    const own = render(<EntryChip type="ssh" icon={ServerIcon} color="rgb(219, 39, 119)" />).container;
    const server = render(<ServerIcon />).container;
    expect(path(own)).toBe(path(server));
    expect(svg(own)).toHaveStyle({ color: "rgb(219, 39, 119)" });
    expect(svg(own)?.getAttribute("class") ?? "").not.toContain("text-entry-ssh");
  });

  it("without a type is a quiet terminal", () => {
    const { container } = render(<EntryChip />);
    expect(svg(container)?.getAttribute("class")).toBe("text-ink-muted");
  });

  it("is skipped by screen readers unless its title says something", () => {
    const { container } = render(<EntryChip type="ssh" live data-cv-hook="x" />);
    expect(container.firstElementChild).toHaveAttribute("aria-hidden", "true");
    expect(container.firstElementChild).toHaveAttribute("data-cv-hook", "x");
    render(<EntryChip type="ssh" live title="Connected" />);
    const named = screen.getByRole("img", { name: "Connected" });
    expect(named).toHaveAttribute("title", "Connected");
    expect(named).not.toHaveAttribute("aria-hidden");
  });

  it("lies flat on request, with the same plate and edge and no shadow", () => {
    const plate = (chip: HTMLElement) => chip.querySelector("svg")!.closest("[class*='border-plate-line']")!;
    const raised = plate(render(<EntryChip type="ssh" size="sm" />).container).className;
    const flat = plate(render(<EntryChip type="ssh" size="sm" flat />).container).className;
    expect(raised).toContain("shadow-raised");
    expect(flat).toBe(raised.replace(" shadow-raised", ""));
  });

  it("has the green dot only while a session is open", () => {
    const { container, rerender } = render(<EntryChip type="ssh" />);
    expect(container.querySelector("[data-live]")).toBeNull();
    rerender(<EntryChip type="ssh" live />);
    expect(container.querySelector("[data-live]")?.classList).toContain("bg-live");
    // Forced colors take every other fill away, and the notch alone looks like a broken corner.
    expect(container.querySelector("[data-live]")?.classList).toContain("forced-colors:bg-[CanvasText]");
  });

  it("only the large chip shows the line, only while connecting, and not with reduced motion", () => {
    const line = (container: HTMLElement) => container.querySelector("[data-connecting]");
    expect(line(render(<EntryChip type="ssh" size="lg" />).container)).toBeNull();
    expect(line(render(<EntryChip type="ssh" size="sm" connecting />).container)).toBeNull();
    expect(line(render(<EntryChip type="ssh" size="md" connecting />).container)).toBeNull();
    expect(line(render(<EntryChip type="ssh" size="lg" connecting />).container)?.classList).toContain("motion-reduce:hidden");
  });
});
