import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { SectionHeader } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("containers", () => {
  it("SectionHeader stays an h3 with the exact title", () => {
    render(<SectionHeader title="Multi-device sync" description="Keep your vault on every device" />);
    expect(screen.getByRole("heading", { level: 3, name: "Multi-device sync" })).toBeInTheDocument();
  });
});

describe("SectionHeader", () => {
  it("is small, strong and quiet, and never uppercase", () => {
    render(<SectionHeader title="Recent connections" />);
    const cls = classes(screen.getByRole("heading", { level: 3 }));
    expect(cls).toEqual(expect.arrayContaining(["text-meta", "font-semibold", "text-ink-muted"]));
    expect(cls).not.toContain("uppercase");
  });

  it("keeps its actions on the title line and its line of words below", () => {
    render(<SectionHeader title="Security" description="For this vault" actions={<button type="button">More</button>} />);
    const heading = screen.getByRole("heading", { level: 3 });
    expect(heading.parentElement).toContainElement(screen.getByRole("button", { name: "More" }));
    expect(heading.parentElement).not.toContainElement(screen.getByText("For this vault"));
  });

  it("spacing sets the space under it: md 8px by default, sm 4px, none", () => {
    const { container } = render(
      <>
        <SectionHeader title="Default" />
        <SectionHeader title="Small" spacing="sm" />
        <SectionHeader title="None" spacing="none" />
      </>,
    );
    const [md, sm, none] = [...container.children];
    expect(classes(md)).toContain("mb-2");
    expect(classes(sm)).toContain("mb-1");
    expect(classes(none).some((c) => c.startsWith("mb-"))).toBe(false);
  });

  it("over rows it starts and ends where they do", () => {
    const { container } = render(
      <>
        <SectionHeader on="rows" title="Today" />
        <SectionHeader title="Security" />
      </>,
    );
    expect(classes(container.children[0])).toContain("px-2");
    expect(classes(container.children[1])).not.toContain("px-2");
  });

  it("shows a count, also of nothing, before its actions and with its hook", () => {
    render(<SectionHeader title="Phones" count={0} countProps={{ "data-cv-count": "" }} actions={<button type="button">Pair</button>} />);
    const count = document.querySelector("[data-cv-count]")!;
    expect(count).toHaveTextContent("0");
    expect(classes(count)).toEqual(["text-meta", "text-ink-muted", "tabular-nums"]);
    expect(count.nextElementSibling).toBe(screen.getByRole("button", { name: "Pair" }));
  });

  it("on a tray it looks like a tray's title, names the section, and lets its sentence wrap", () => {
    render(
      <section aria-labelledby="paired">
        <SectionHeader on="tray" titleId="paired" title="Paired phones" description="These phones can answer your agent." actions={<button type="button">Pair</button>} />
      </section>,
    );
    expect(screen.getByRole("region", { name: "Paired phones" })).toBeInTheDocument();
    const heading = screen.getByRole("heading", { level: 3, name: "Paired phones" });
    expect(classes(heading)).toEqual(expect.arrayContaining(["text-body", "font-medium", "text-ink-secondary"]));
    expect(classes(screen.getByText("These phones can answer your agent."))).not.toContain("truncate");
  });
});
