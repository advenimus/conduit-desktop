import { describe, it, expect, afterEach } from "vitest";
import { render, screen, cleanup } from "@testing-library/react";
import { CountBadge, Tag } from "../..";

afterEach(cleanup);

describe("Tag and CountBadge", () => {
  it("each tone uses its token pair", () => {
    render(
      <>
        <Tag>Neutral</Tag>
        <Tag tone="info">Info</Tag>
        <Tag tone="warning">Warning</Tag>
        <Tag tone="danger">Danger</Tag>
        <Tag tone="success">Success</Tag>
      </>,
    );
    expect(screen.getByText("Neutral").className).toContain("bg-hover");
    expect(screen.getByText("Info").className).toContain("bg-info-bg");
    expect(screen.getByText("Warning").className).toContain("bg-waiting");
    expect(screen.getByText("Danger").className).toContain("text-danger");
    expect(screen.getByText("Success").className).toContain("text-success");
    for (const name of ["Neutral", "Info", "Warning", "Danger", "Success"]) {
      const cls = screen.getByText(name).className.split(" ");
      expect(cls).toEqual(expect.arrayContaining(["text-meta", "rounded", "min-h-5"]));
      expect(cls.some((c) => /^(font-semibold|rounded-full)$/.test(c))).toBe(false);
    }
  });

  it("a toned tag has the line of its tone; a neutral one shows no line", () => {
    render(
      <>
        <Tag>Neutral</Tag>
        <Tag tone="warning">Warning</Tag>
        <Tag tone="danger">Danger</Tag>
      </>,
    );
    expect(screen.getByText("Neutral")).toHaveClass("border", "border-transparent");
    expect(screen.getByText("Warning")).toHaveClass("border", "border-waiting-line");
    expect(screen.getByText("Danger")).toHaveClass("border", "border-danger-border");
  });

  it("takes 2px off the side an icon sits on", () => {
    render(
      <>
        <Tag>Plain</Tag>
        <Tag icon="lock">Locked</Tag>
      </>,
    );
    expect(screen.getByText("Plain")).toHaveClass("pl-1.5", "pr-1.5");
    expect(screen.getByText("Locked")).toHaveClass("pl-1", "pr-1.5");
  });

  it("a badge keeps its one-line height and grows when its text wraps, never spilling over what is above or below", () => {
    render(<Tag>Changes not yet synced</Tag>);
    const className = screen.getByText("Changes not yet synced").className;
    expect(className).toContain("min-h-5");
    expect(className.split(" ")).not.toContain("h-5");
    expect(className).not.toContain("whitespace-nowrap");
  });

  it("is never wider than the line it stands on, so one long word breaks", () => {
    render(<Tag>acme-infrastructure-production</Tag>);
    expect(screen.getByText("acme-infrastructure-production")).toHaveClass("max-w-full", "wrap-anywhere");
  });

  it("the count badge is at least 16px round with 12px text and no arbitrary values", () => {
    render(<CountBadge count={7} />);
    const cls = screen.getByText("7").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["h-4", "min-w-4", "border", "px-0.75", "rounded-full", "text-meta", "bg-raised", "text-ink"]));
    expect(cls.some((c) => c.includes("["))).toBe(false);
  });

  it("never fills a count with the accent; the warning tone is for what waits on the user", () => {
    render(<CountBadge tone="warning" count={2} />);
    const cls = screen.getByText("2").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["bg-waiting", "border-waiting-line", "text-warning"]));
    expect(cls).not.toContain("bg-badge");
  });

  it("caps a large count", () => {
    render(<CountBadge count={250} max={99} />);
    expect(screen.getByText("99+")).toBeInTheDocument();
  });
});
