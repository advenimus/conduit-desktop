import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { EntryChip, TreeRow } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("TreeRow", () => {
  it("is a treeitem with aria-level, aria-expanded on containers and 12px indent per level", () => {
    const onToggle = vi.fn();
    render(
      <div role="tree" aria-label="Entries">
        <TreeRow depth={0} expanded onToggle={onToggle} leading="folder">
          Servers
        </TreeRow>
        <TreeRow depth={2} leading="terminal" selected>
          web-01
        </TreeRow>
      </div>,
    );
    const [folder, leaf] = screen.getAllByRole("treeitem");
    expect(folder).toHaveAttribute("aria-level", "1");
    expect(folder).toHaveAttribute("aria-expanded", "true");
    expect(leaf).toHaveAttribute("aria-level", "3");
    expect(leaf).not.toHaveAttribute("aria-expanded");
    expect(leaf).toHaveAttribute("aria-selected", "true");
    // 4px + 2 levels × 12px; jsdom folds the calc() to calc(28px).
    expect(leaf.style.paddingLeft).toMatch(/^calc\((4px \+ 24px|28px)\)$/);
    expect(folder.style.paddingLeft).toMatch(/^calc\((4px \+ 0px|4px)\)$/);
    expect(folder.querySelector("[data-twistie]")).not.toBeNull();
    expect(leaf.querySelector("[data-twistie]")).not.toBeNull();
    fireEvent.click(folder.querySelector("[data-twistie]") as Element);
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("shows the focus ring inside the row, on its own and under the page's rules", () => {
    render(
      <TreeRow depth={0} tabIndex={0}>
        web-01
      </TreeRow>,
    );
    const row = screen.getByRole("treeitem");
    expect(ownFocusLook(row)).toBe("inside");
    expect(pageFocusLook(row)).toBe("inside");
  });

  it("draws a line at rest under the middle of the chevron of every level above", () => {
    render(
      <>
        <TreeRow depth={0} expanded>
          Production
        </TreeRow>
        <TreeRow depth={2} selected>
          web-01
        </TreeRow>
      </>,
    );
    const [top, deep] = screen.getAllByRole("treeitem");
    expect(top.querySelector("[data-indent-guide]")).toBeNull();
    const lines = [...deep.querySelectorAll<HTMLElement>("[data-indent-guide]")];
    expect(lines.map((line) => line.style.left)).toEqual(["12px", "24px"]);
    // See-through, so a selected row does not break them, and under the row's outline, so they do not cut its ring.
    for (const line of lines) expect(classes(line)).toEqual(expect.arrayContaining(["bg-line", "-z-10", "pointer-events-none"]));
    expect(classes(deep)).toEqual(expect.arrayContaining(["relative", "isolate"]));
  });

  it("sets a row that holds others apart by weight and ink, and leaves quiet", () => {
    render(
      <>
        <TreeRow depth={0} expanded={false}>
          Production
        </TreeRow>
        <TreeRow depth={1}>web-01</TreeRow>
      </>,
    );
    const [folder, leaf] = screen.getAllByRole("treeitem");
    expect(classes(folder)).toEqual(expect.arrayContaining(["font-medium", "text-ink"]));
    expect(classes(leaf)).toContain("text-ink-secondary");
    expect(classes(leaf)).not.toContain("font-medium");
  });

  it("answers the pointer at once: the hover fill does not fade, as a tree scrolls hundreds of rows under it", () => {
    render(<TreeRow depth={1}>web-01</TreeRow>);
    const row = classes(screen.getByRole("treeitem"));
    expect(row).toContain("hover:bg-hover");
    expect(row.filter((name) => name.startsWith("transition"))).toEqual([]);
  });

  it("gives drawings and chips the same width, so names line up", () => {
    render(
      <TreeRow depth={0} leading="folder">
        Production
      </TreeRow>,
    );
    expect(classes(screen.getByRole("treeitem").querySelector("[data-leading]"))).toContain("w-chip");
  });

  it("keeps meta at the right end and lets it give way before the name", () => {
    const view = render(
      <TreeRow depth={0} meta="grafana.acme.example">
        web-01
      </TreeRow>,
    );
    const name = screen.getByText("web-01");
    const meta = screen.getByRole("treeitem").querySelector("[data-meta]")!;
    expect(meta.textContent).toBe("grafana.acme.example");
    expect(name.nextElementSibling).toBe(meta);
    expect(classes(name)).not.toContain("grow");
    expect(classes(meta)).toEqual(expect.arrayContaining(["flex-1", "min-w-0"]));
    view.rerender(<TreeRow depth={0}>web-01</TreeRow>);
    expect(classes(screen.getByText("web-01"))).toContain("grow");
  });
});

describe("TreeRow's meta in a tight row", () => {
  const drawn = (meta: string | number) => {
    cleanup();
    render(
      <TreeRow depth={0} meta={meta}>
        Entry
      </TreeRow>,
    );
    return screen.getByRole("treeitem").querySelector("[data-meta]")!.firstElementChild!;
  };

  it("keeps 16px between the name and words or numbers", () => {
    for (const meta of ["grafana.acme.example", "10.0.20.5", 7]) expect(classes(drawn(meta))).toContain("pl-4");
  });

  const cut = () => screen.getByRole("treeitem").querySelector("[data-cut]");

  it("shows words whole on one line with their cut form, which only gets a line of its own without room for them", () => {
    const whole = drawn("grafana.acme.example");
    expect(classes(whole)).toEqual(expect.arrayContaining(["shrink-0", "grow-99999", "whitespace-nowrap", "text-right"]));
    expect(whole.nextElementSibling).toBe(cut());
    expect(classes(whole.parentElement)).toEqual(expect.arrayContaining(["h-4", "flex-wrap", "content-end", "overflow-hidden"]));
    drawn("10.0.20.5");
    expect(cut()).toBeNull();
  });

  it("sets cut words to the right edge and takes them away with less than 48px", () => {
    drawn("grafana.acme.example");
    const line = cut()!.firstElementChild!;
    // 64px with the 16px in front of them.
    expect(classes(line)).toEqual(expect.arrayContaining(["pl-4", "flex-[1_1_4rem]"]));
    expect(classes(line.firstElementChild)).toEqual(expect.arrayContaining(["text-right", "break-all", "whitespace-normal"]));
  });

  it("never cuts words right behind a dot: a dot goes together with the letter after it", () => {
    drawn("grafana.acme.example");
    expect(cut()!.querySelector("[data-words]")).toHaveAttribute("data-words", "grafana.\u2060acme.\u2060example");
    drawn("svc-admin");
    expect(cut()!.querySelector("[data-words]")).toHaveAttribute("data-words", "svc-admin");
  });
});

describe("TreeRow's place", () => {
  it("stands at the very end, behind the meta, and keeps 56px when the name is long", () => {
    render(
      <TreeRow depth={0} meta="10.0.10.11" place={<span>Acme</span>}>
        web-01
      </TreeRow>,
    );
    const row = screen.getByRole("treeitem");
    const place = row.querySelector("[data-place]")!;
    expect(row.lastElementChild).toBe(place);
    expect(place.previousElementSibling).toBe(row.querySelector("[data-meta]"));
    expect(classes(place)).toEqual(expect.arrayContaining(["min-w-14", "shrink-99999", "justify-end"]));
    expect(row).toHaveAccessibleName("web-01");
  });

  it("lets the place take up to half of a wide tree, and no less than before of a narrow one", () => {
    render(<TreeRow depth={0} place={<span>Acme</span>}>web-01</TreeRow>);
    const place = screen.getByRole("treeitem").querySelector("[data-place]");
    expect(classes(place)).toContain("max-w-[max(--spacing(42),50%)]");
    expect(classes(place)).not.toContain("max-w-42");
  });

  it("gives its room to the field while the name is changed", () => {
    render(
      <TreeRow depth={0} place={<span>Acme</span>} rename={{ value: "web-01", label: "Rename web-01", onDone: () => {} }}>
        web-01
      </TreeRow>,
    );
    expect(screen.queryByText("Acme")).toBeNull();
  });
});

describe("TreeRow in forced colors, where every fill is gone", () => {
  it("outlines the selected row and gives the lines a color of the system's", () => {
    render(
      <TreeRow depth={1} selected>
        web-01
      </TreeRow>,
    );
    const row = screen.getByRole("treeitem");
    expect(classes(row)).toEqual(expect.arrayContaining(["forced-colors:outline-1", "forced-colors:outline-[Highlight]"]));
    expect(classes(row.querySelector("[data-indent-guide]"))).toContain("forced-colors:bg-[CanvasText]");
  });
});

describe("TreeRow's right edge", () => {
  it("ends names, stars and meta 12px from the row's end, and leaves a control 8px", () => {
    render(
      <>
        <TreeRow depth={0} meta={7}>
          Production
        </TreeRow>
        <TreeRow depth={0}>web-01</TreeRow>
        <TreeRow depth={0} trailing={<button type="button">More</button>}>
          Office
        </TreeRow>
        <TreeRow depth={0} rename={{ value: "db-01", label: "Rename db-01", onDone: () => {} }}>
          db-01
        </TreeRow>
      </>,
    );
    const ends = screen.getAllByRole("treeitem").map((row) => classes(row).filter((c) => c.startsWith("pr-")));
    expect(ends).toEqual([["pr-3"], ["pr-3"], ["pr-2"], ["pr-2"]]);
    expect(classes(screen.getByText("7")).some((c) => c.startsWith("pr-"))).toBe(false);
  });
});

describe("TreeRow for screen readers", () => {
  it("is named by its children alone, not by the chip or the meta", () => {
    render(
      <TreeRow depth={0} leading={<EntryChip size="sm" type="ssh" live title="Connected" />} meta="10.0.10.11" aria-description="Connected, 10.0.10.11">
        web-01
      </TreeRow>,
    );
    const row = screen.getByRole("treeitem", { name: "web-01" });
    expect(row).toHaveAccessibleName("web-01");
    expect(row).toHaveAccessibleDescription("Connected, 10.0.10.11");
  });

  it("keeps the lines of a dimmed row as strong as those around it", () => {
    render(
      <TreeRow depth={1} dimmed meta="10.0.10.14">
        web-02
      </TreeRow>,
    );
    const row = screen.getByRole("treeitem");
    expect(classes(row)).not.toContain("opacity-60");
    expect(classes(row.querySelector("[data-indent-guide]"))).not.toContain("opacity-60");
    expect(classes(row.querySelector("[data-meta]"))).toContain("opacity-60");
  });
});

describe("TreeRow rename", () => {
  function draw() {
    const onDone = vi.fn();
    const onRow = vi.fn();
    render(
      <TreeRow depth={0} meta="10.0.10.11" onClick={onRow} onDoubleClick={onRow} rename={{ value: "web-01", label: "Rename web-01", onDone }}>
        web-01
      </TreeRow>,
    );
    return { onDone, onRow, field: screen.getByRole<HTMLInputElement>("textbox", { name: "Rename web-01" }) };
  }

  it("puts a field with the name selected in the name's place, without the meta", () => {
    const { field } = draw();
    expect(field).toHaveFocus();
    expect([field.selectionStart, field.selectionEnd]).toEqual([0, "web-01".length]);
    expect(screen.queryByText("10.0.10.11")).toBeNull();
    expect(ownFocusLook(field)).toBe("inside");
  });

  it("hands over the text on Enter and on leaving the field, and null on Escape", () => {
    const { field, onDone } = draw();
    fireEvent.change(field, { target: { value: "web-02" } });
    fireEvent.keyDown(field, { key: "Enter" });
    fireEvent.blur(field);
    fireEvent.keyDown(field, { key: "Escape" });
    expect(onDone.mock.calls).toEqual([["web-02"], ["web-02"], [null]]);
  });

  it("does not press the row when the pointer is used in the field", () => {
    const { field, onRow } = draw();
    fireEvent.click(field);
    fireEvent.doubleClick(field);
    expect(onRow).not.toHaveBeenCalled();
  });
});

describe("TreeRow counts", () => {
  it.each([3, 128, "10.0.20.5", "172.16.109.209", "10.0.20.5:8443", "2001:db8::7"])("shows %s whole or not at all: without the room it wraps out of its line", (meta) => {
    render(
      <TreeRow depth={0} meta={meta}>
        db-02
      </TreeRow>,
    );
    const text = classes(screen.getByText(String(meta)));
    expect(text).toEqual(expect.arrayContaining(["shrink-0", "whitespace-nowrap"]));
    expect(text).not.toContain("truncate");
    expect(classes(screen.getByRole("treeitem").querySelector("[data-meta]"))).toEqual(expect.arrayContaining(["h-4", "flex-wrap", "overflow-hidden", "before:h-4"]));
  });

  it("lines up digits, and leaves the signs in a user name or a web address close", () => {
    render(
      <>
        {[128, "10.0.20.5", "2001:db8::7", "svc-admin", "grafana.acme.example"].map((meta) => (
          <TreeRow key={meta} depth={0} meta={meta}>
            Entry
          </TreeRow>
        ))}
      </>,
    );
    const lined = screen.getAllByRole("treeitem").map((row) => classes(row.querySelector("[data-meta]")).includes("tabular-nums"));
    expect(lined).toEqual([true, true, true, false, false]);
  });
});

describe("TreeRow states", () => {
  it("does not look pressed while a button inside it is", () => {
    render(
      <TreeRow depth={0} trailing={<button type="button">More</button>}>
        Office
      </TreeRow>,
    );
    const row = classes(screen.getByRole("treeitem"));
    expect(row).toEqual(expect.arrayContaining(["active:bg-selected", "active:has-[button:active]:bg-hover"]));
  });

  it("puts the name of an open session in full ink, at the weight of the other entries", () => {
    render(
      <>
        <TreeRow depth={0} live>
          db-01
        </TreeRow>
        <TreeRow depth={0} live dimmed>
          web-02
        </TreeRow>
      </>,
    );
    const [open, faded] = screen.getAllByRole("treeitem").map(classes);
    expect(open).toContain("text-ink");
    expect(open).not.toContain("font-medium");
    expect(faded).toContain("text-ink-muted");
  });

  it("dropTarget draws the drop fill and accent outline; dimmed fades an unselected row", () => {
    render(
      <>
        <TreeRow depth={0} dropTarget>
          Drop here
        </TreeRow>
        <TreeRow depth={0} dimmed>
          Locked
        </TreeRow>
        <TreeRow depth={0} dimmed selected>
          Locked selected
        </TreeRow>
      </>,
    );
    const [drop, dim, dimSelected] = screen.getAllByRole("treeitem");
    expect(classes(drop)).toEqual(expect.arrayContaining(["bg-(--c-drop-bg)", "outline-accent"]));
    expect(classes(drop)).not.toContain("hover:bg-hover");
    expect(classes(dim)).toContain("text-ink-muted");
    expect(classes(screen.getByText("Locked"))).toContain("opacity-60");
    expect(classes(screen.getByText("Locked selected"))).not.toContain("opacity-60");
    expect(classes(dimSelected)).toContain("bg-selected");
    for (const row of [drop, dim, dimSelected]) expect(classes(row).some((c) => c.endsWith("!"))).toBe(false);
  });
});
