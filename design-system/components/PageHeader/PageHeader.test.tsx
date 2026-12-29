import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { Button, EntryChip, IconButton, PageHeader } from "../..";

afterEach(cleanup);

const classes = (el: Element | null) => (el?.getAttribute("class") ?? "").split(" ");

describe("PageHeader", () => {
  it("has a page title, one meta line and actions on the right", () => {
    render(<PageHeader title="Northwind Infrastructure" meta="19 entries and 5 folders" actions={<button type="button">New entry</button>} />);
    expect(classes(screen.getByRole("heading", { level: 1, name: "Northwind Infrastructure" }))).toEqual(expect.arrayContaining(["text-page", "font-semibold"]));
    expect(classes(screen.getByText("19 entries and 5 folders"))).toEqual(expect.arrayContaining(["text-meta", "text-ink-muted"]));
    expect(screen.getByRole("button", { name: "New entry" })).toBeInTheDocument();
    expect(screen.queryByRole("banner")).toBeNull();
  });

  it("an entry's page has the smaller title, and its actions follow that line", () => {
    render(<PageHeader kind="entry" title="web-01" actions={<button type="button">Open session</button>} />);
    expect(classes(screen.getByRole("heading", { level: 1 }))).toContain("text-title");
    expect(classes(screen.getByRole("button").parentElement)).toContain("h-(--c-text-title-lh)");
  });

  it("takes the actions under the title when the page is narrow, by its own width", () => {
    const { container } = render(<PageHeader title="Agent activity" className="mb-6" actions={<button type="button">Export CSV</button>} />);
    const header = container.firstElementChild;
    expect(classes(header)).toEqual(["@container/page-header", "mb-6"]);
    expect(classes(header?.firstElementChild ?? null)).toContain("@max-[420px]/page-header:flex-col");
    expect(classes(screen.getByRole("button").parentElement)).toEqual(expect.arrayContaining(["@max-[420px]/page-header:h-auto", "@max-[420px]/page-header:flex-wrap"]));
  });

  it("ends an icon button with its drawing on the edge, alone or as the last of a group, and leaves a worded button there", () => {
    const more = <IconButton icon="plus" label="New entry" />;
    const { rerender } = render(<PageHeader title="Production" actions={<><Button>Open all</Button>{more}</>} />);
    const pulled = () => {
      const box = screen.getByRole("heading").closest(".items-start.gap-4")?.lastElementChild;
      const selector = classes(box ?? null).find((name) => name.endsWith(":-mr-1.5"))?.replace(/^\[&(.*)\]:-mr-1\.5$/, ":scope$1");
      return selector && box ? [...box.querySelectorAll(selector)] : null;
    };
    expect(pulled()).toEqual([screen.getByRole("button", { name: "New entry" })]);

    rerender(<PageHeader title="Production" actions={<div data-testid="group"><IconButton icon="star" label="Add to favorites" />{more}</div>} />);
    expect(pulled()).toEqual([screen.getByTestId("group")]);

    rerender(<PageHeader title="Production" actions={<><div>{more}</div><Button>Open all</Button></>} />);
    expect(pulled()).toEqual([]);
  });

  it("puts the large chip before both lines, and centers a name alone and its actions on it", () => {
    const actions = <button type="button">Open session</button>;
    const { rerender } = render(<PageHeader kind="entry" leading={<EntryChip size="lg" title="Connected" live />} title="web-01" meta="SSH" actions={actions} />);
    const words = () => screen.getByRole("heading", { level: 1, name: "web-01" }).parentElement;
    expect(words()?.previousElementSibling).toBe(screen.getByRole("img", { name: "Connected" }));
    expect(classes(words())).toEqual(expect.arrayContaining(["min-h-11", "justify-center"]));
    expect(classes(screen.getByRole("button").parentElement)).toContain("h-(--c-text-title-lh)");

    rerender(<PageHeader kind="entry" leading={<EntryChip size="lg" />} title="web-01" actions={actions} />);
    expect(classes(screen.getByRole("button").parentElement)).toContain("h-11");
  });

  it("breaks one very long word in the line under the title instead of running off the page", () => {
    render(<PageHeader title="Home" meta="Clientvaultforthenorthwindtradingcompany: 0 entries" />);
    expect(screen.getByText(/Clientvault/)).toHaveClass("wrap-anywhere");
  });
});
