import { describe, it, expect, vi, afterEach } from "vitest";
import { createRef } from "react";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import {
  Tag,
  Banner,
  Button,
  Callout,
  Card,
  CountBadge,
  EmptyState,
  Kbd,
  SectionHeader,
  Select,
  SettingsRow,
  Spinner,
  Switch,
  ToastCard,
} from "..";

afterEach(cleanup);

describe("Spinner", () => {
  it("is decorative by default and never role=status", () => {
    const { container } = render(<Spinner />);
    const svg = container.querySelector("svg") as SVGElement;
    expect(svg).toHaveAttribute("aria-hidden", "true");
    expect(container.querySelector("[role=status]")).toBeNull();
  });

  it("turns a plain element around the icon, never the svg, and stands still for reduced motion", () => {
    const { container } = render(<Spinner text="Loading..." />);
    const turning = container.querySelector(".animate-spin");
    expect(turning).toBeInstanceOf(HTMLElement);
    expect(turning).toHaveClass("motion-reduce:animate-none");
    expect([...turning!.children].map((child) => child.tagName)).toEqual(["svg"]);
    expect(turning).toHaveTextContent("");
  });

  it("with a label it is an image with that name", () => {
    render(<Spinner label="Loading vault" />);
    expect(screen.getByRole("img", { name: "Loading vault" })).toBeInTheDocument();
  });

  it("with text it renders the text as visible text next to the icon (B35)", () => {
    const { container } = render(<Spinner text="Looking for copies..." />);
    expect(screen.getByText("Looking for copies...")).toBeVisible();
    expect(container.textContent).toBe("Looking for copies...");
    expect(container.querySelector("[role=status]")).toBeNull();
  });

  it("forwards ref, className and data-* hooks to one root element, with or without text", () => {
    const iconOnly = createRef<HTMLSpanElement>();
    const withText = createRef<HTMLSpanElement>();
    render(
      <>
        <Spinner ref={iconOnly} className="text-accent" data-cv-busy="icon" />
        <Spinner ref={withText} text="Opening..." data-cv-busy="text" />
      </>,
    );
    expect(iconOnly.current).toBe(document.querySelector('[data-cv-busy="icon"]'));
    expect(iconOnly.current?.className).toContain("text-accent");
    expect(iconOnly.current?.querySelector("svg")).not.toBeNull();
    expect(withText.current).toBe(document.querySelector('[data-cv-busy="text"]'));
    expect(withText.current).toHaveTextContent("Opening...");
  });

  it("renders at 12, 16 or 24", () => {
    const { container } = render(<Spinner size={24} />);
    expect(container.querySelector("svg")).toHaveAttribute("width", "24");
  });
});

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
    expect(screen.getByText("Warning").className).toContain("bg-warning-bg");
    expect(screen.getByText("Danger").className).toContain("text-danger");
    expect(screen.getByText("Success").className).toContain("text-success");
    for (const name of ["Neutral", "Info", "Warning", "Danger", "Success"]) {
      const cls = screen.getByText(name).className.split(" ");
      expect(cls).toEqual(expect.arrayContaining(["text-meta", "rounded", "min-h-5"]));
      expect(cls.some((c) => /^(border|font-semibold|rounded-full)$/.test(c))).toBe(false);
    }
  });

  it("a badge keeps its one-line height and grows when its text wraps, never spilling over what is above or below", () => {
    render(<Tag>Changes not yet synced</Tag>);
    const className = screen.getByText("Changes not yet synced").className;
    expect(className).toContain("min-h-5");
    expect(className.split(" ")).not.toContain("h-5");
    expect(className).not.toContain("whitespace-nowrap");
  });

  it("the count badge is at least 16px round with 12px text and no arbitrary values", () => {
    render(<CountBadge count={7} />);
    const cls = screen.getByText("7").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["h-4", "min-w-4", "px-1", "rounded-full", "text-meta", "bg-raised", "text-ink"]));
    expect(cls.some((c) => c.includes("["))).toBe(false);
  });

  it("never fills a count with the accent; the warning tone is for what waits on the user", () => {
    render(<CountBadge tone="warning" count={2} />);
    const cls = screen.getByText("2").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["bg-warning-bg", "text-warning"]));
    expect(cls).not.toContain("bg-badge");
  });

  it("caps a large count", () => {
    render(<CountBadge count={250} max={99} />);
    expect(screen.getByText("99+")).toBeInTheDocument();
  });
});

describe("Kbd", () => {
  it("renders a kbd element", () => {
    render(<Kbd>Ctrl+P</Kbd>);
    expect(screen.getByText("Ctrl+P").tagName).toBe("KBD");
  });

  it("onFilled swaps the border and text for white, for a hint inside a filled button", () => {
    render(<Kbd onFilled>Ctrl+N</Kbd>);
    const cls = screen.getByText("Ctrl+N").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["border-white/40", "text-white"]));
    expect(cls).not.toContain("border-control");
    expect(cls).not.toContain("text-ink-muted");
  });
});

describe("Callout", () => {
  it("danger callouts put their text in p[data-cv-error] (B8)", () => {
    render(<Callout tone="danger">That password did not work.</Callout>);
    const error = document.querySelector("[data-cv-error]");
    expect(error?.tagName).toBe("P");
    expect(error).toHaveTextContent("That password did not work.");
  });

  it("other tones have no error hook, and actions are small buttons", () => {
    const onRetry = vi.fn();
    render(
      <Callout tone="info" title="Heads up" actions={<Button size="sm" onClick={onRetry}>Retry</Button>}>
        Sync is paused.
      </Callout>,
    );
    expect(document.querySelector("[data-cv-error]")).toBeNull();
    expect(screen.getByText("Heads up").className).toContain("font-semibold");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(onRetry).toHaveBeenCalled();
  });

  it("each tone sits on its 6% fill with the neutral hairline; only the icon carries the tone colour", () => {
    const tones = ["info", "warning", "danger", "success"] as const;
    const { container } = render(<>{tones.map((t) => <Callout key={t} tone={t} title={t}>Body</Callout>)}</>);
    const boxes = [...container.children] as HTMLElement[];
    tones.forEach((tone, i) => {
      const cls = boxes[i].className.split(" ");
      expect(cls).toEqual(expect.arrayContaining([`bg-${tone}-fill`, `border-${tone}-border`]));
      expect(cls.some((c) => /^text-(info|warning|danger|success)$/.test(c))).toBe(false);
      expect(boxes[i].querySelector("svg")?.closest(`.text-${tone}`)).not.toBeNull();
    });
  });

  it("has no close button unless onDismiss is set", () => {
    render(<Callout title="Heads up">Sync is paused.</Callout>);
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("with onDismiss, ends with a small Dismiss button that calls it", () => {
    const onDismiss = vi.fn();
    const onStart = vi.fn();
    const { container } = render(
      <Callout size="sm" title="Try Pro free for 30 days" onDismiss={onDismiss} actions={<Button size="sm" onClick={onStart}>Start free trial</Button>} />,
    );
    const dismiss = screen.getByRole("button", { name: "Dismiss" });
    expect(dismiss).toHaveAttribute("title", "Dismiss");
    expect(dismiss.className).toContain("size-6");
    expect(container.firstElementChild?.lastElementChild).toBe(dismiss);

    fireEvent.click(dismiss);
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(onStart).not.toHaveBeenCalled();
  });

  it("takes a dismissLabel and keeps the danger error hook", () => {
    const onDismiss = vi.fn();
    render(
      <Callout tone="danger" onDismiss={onDismiss} dismissLabel="Hide this error">
        That password did not work.
      </Callout>,
    );
    fireEvent.click(screen.getByRole("button", { name: "Hide this error" }));
    expect(onDismiss).toHaveBeenCalledTimes(1);
    expect(document.querySelector("p[data-cv-error]")).toHaveTextContent("That password did not work.");
  });
});

describe("Banner", () => {
  it("keeps role=status, span.flex-1 with data-cv-banner-text and exact button labels (B14, B15)", () => {
    const onReview = vi.fn();
    render(
      <Banner tone="warn" actions={[{ label: "Review", onClick: onReview, primary: true }, { label: "Not Now", onClick: () => {} }]}>
        3 changes need review
      </Banner>,
    );
    const banner = screen.getByRole("status");
    const text = banner.querySelector("span.flex-1");
    expect(text).toHaveAttribute("data-cv-banner-text");
    expect(text).toHaveTextContent("3 changes need review");
    const labels = [...banner.querySelectorAll("button")].map((b) => b.textContent?.trim());
    expect(labels).toEqual(["Review", "Not Now"]);
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    expect(onReview).toHaveBeenCalled();
    expect(banner.className).toContain("bg-warning-fill");
  });

  it("draws actions as small buttons, filled where primary (D-27), inside the 26px row", () => {
    render(
      <Banner tone="lock" actions={[{ label: "Use here instead", onClick: () => {}, primary: true }, { label: "Later", onClick: () => {}, disabled: true }]}>
        This vault is open on another device.
      </Banner>,
    );
    const primary = screen.getByRole("button", { name: "Use here instead" }).className.split(" ");
    const secondary = screen.getByRole("button", { name: "Later" });
    expect(primary).toEqual(expect.arrayContaining(["h-control-sm", "bg-btn-primary", "ml-2"]));
    expect(primary).not.toContain("underline");
    expect(secondary.className.split(" ")).toEqual(expect.arrayContaining(["h-control-sm", "bg-(--c-btn-secondary-bg)"]));
    expect(secondary).toBeDisabled();
  });

  it('status={false} leaves out role="status" for the offline banners', () => {
    render(
      <Banner tone="warn" icon="wifiOff" status={false} align="center" actions={[{ label: "Reconnect", onClick: () => {} }]}>
        Offline: working with cached features.
      </Banner>,
    );
    expect(screen.queryByRole("status")).toBeNull();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  });

  it('align="center" centers icon, text and actions as one group, the text not growing', () => {
    const { container } = render(
      <Banner tone="warn" status={false} align="center" actions={[{ label: "Reconnect", onClick: () => {} }]}>
        Offline
      </Banner>,
    );
    const row = container.firstElementChild as HTMLElement;
    expect(row.className.split(" ")).toContain("justify-center");
    const text = row.querySelector("[data-cv-banner-text]") as HTMLElement;
    expect(text.className.split(" ")).not.toContain("flex-1");
    expect(row.querySelector("span.flex-1")).toBeNull();
  });

  it("info and lock tones use the neutral selected background", () => {
    render(
      <>
        <Banner tone="info">Info</Banner>
        <Banner tone="lock">Locked</Banner>
      </>,
    );
    for (const el of screen.getAllByRole("status")) expect(el.className).toContain("bg-selected");
  });

  it("stays 28px tall: the 6 + 16 + 6 text line fills it, so the divider is drawn inside instead of added", () => {
    render(<Banner tone="info">Info</Banner>);
    const classes = screen.getByRole("status").className.split(" ");
    expect(classes).toContain("min-h-(--c-banner-h)");
    expect(classes).toContain("shadow-[inset_0_-1px_0_var(--c-divider)]");
    expect(classes).not.toContain("border-b");
    expect(screen.getByText("Info").className.split(" ")).toEqual(expect.arrayContaining(["py-1.5", "leading-4"]));
  });
});

describe("containers", () => {
  it("Card is raised: the overlay surface, a hairline, a 10px radius and 16px padding, never a well", () => {
    render(<Card>Inside</Card>);
    const cls = screen.getByText("Inside").className.split(" ");
    expect(cls).toEqual(expect.arrayContaining(["rounded-lg", "border", "border-card-border", "bg-overlay", "p-4"]));
    expect(cls).not.toContain("bg-well");
  });

  it("SectionHeader stays an h3 with the exact title", () => {
    render(<SectionHeader title="Multi-device sync" description="Keep your vault on every device" />);
    expect(screen.getByRole("heading", { level: 3, name: "Multi-device sync" })).toBeInTheDocument();
  });

  it("EmptyState shows its title, description and action", () => {
    render(<EmptyState icon="folder" title="No entries" description="Add one to get started" action={<Button>New entry</Button>} />);
    expect(screen.getByText("No entries")).toBeInTheDocument();
    expect(screen.getByText("Add one to get started")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "New entry" })).toBeInTheDocument();
  });

  it("EmptyState compact flush drops the side inset, without an important override", () => {
    const view = render(<EmptyState compact title="No chats yet" data-testid="empty" />);
    expect(screen.getByTestId("empty").className.split(" ")).toContain("px-2");
    view.rerender(<EmptyState compact flush title="No chats yet" data-testid="empty" />);
    const cls = screen.getByTestId("empty").className.split(" ");
    expect(cls).not.toContain("px-2");
    expect(cls.some((c) => c.endsWith("!"))).toBe(false);
  });

  it("EmptyState passes titleProps to the title in both looks", () => {
    const view = render(<EmptyState title="Nothing to review" titleProps={{ "data-testid": "title", "data-cv-empty-title": "" }} />);
    expect(screen.getByTestId("title")).toHaveTextContent("Nothing to review");
    expect(screen.getByTestId("title")).toHaveAttribute("data-cv-empty-title");
    view.rerender(<EmptyState compact title="No chats yet" titleProps={{ "data-testid": "title" }} />);
    expect(screen.getByTestId("title").tagName).toBe("P");
    expect(screen.getByTestId("title")).toHaveTextContent("No chats yet");
  });

  it("SettingsRow with a toggle keeps the label and the switch as a direct child of the toggle row (B22, B39)", () => {
    const onChange = vi.fn();
    render(
      <SettingsRow title="Local Backup" description="Keep copies on this device" toggle={<Switch checked={false} onChange={onChange} data-cv-toggle="local" />} />,
    );
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "Local Backup") as HTMLLabelElement;
    expect(label).toBeTruthy();
    const row = label.closest(".justify-between") as HTMLElement;
    expect(row).toHaveAttribute("data-cv-toggle-row");
    const toggle = row.querySelector(":scope > button");
    expect(toggle).toHaveAttribute("data-cv-toggle", "local");
    expect(toggle).toHaveAttribute("role", "switch");
    fireEvent.click(label);
    expect(onChange).toHaveBeenCalledWith(true);
  });

  it("SettingsRow badge sits right after the title, outside its label, and keeps the switch a direct child (B39)", () => {
    render(
      <SettingsRow
        title="Cloud Backup"
        badge={<span data-testid="badge">Pro and Team</span>}
        toggle={<Switch checked={false} onChange={() => {}} data-cv-toggle="cloud" />}
      />,
    );
    const label = [...document.querySelectorAll("label")].find((l) => l.textContent === "Cloud Backup") as HTMLLabelElement;
    expect(label).toBeTruthy();
    const badge = screen.getByTestId("badge");
    expect(label.contains(badge)).toBe(false);
    expect(label.nextElementSibling).toBe(badge);
    const row = label.closest("[data-cv-toggle-row]") as HTMLElement;
    expect(row.querySelector(":scope > button")).toHaveAttribute("data-cv-toggle", "cloud");
  });

  it("SettingsRow badge also follows a plain title", () => {
    render(<SettingsRow title="Idle lock" badge={<span data-testid="aside">Pro</span>} />);
    expect(screen.getByText("Idle lock").nextElementSibling).toBe(screen.getByTestId("aside"));
  });

  it("SettingsRow control sits on the right of the title line; htmlFor makes the title its label", () => {
    render(
      <SettingsRow
        title="Default shell"
        description="For new local terminals."
        htmlFor="shell"
        control={
          <Select id="shell" width="md" value="zsh" onChange={() => {}}>
            <option value="zsh">Zsh</option>
          </Select>
        }
      />,
    );
    const select = screen.getByRole("combobox", { name: "Default shell" });
    const line = screen.getByText("Default shell").closest(".justify-between") as HTMLElement;
    expect(line).not.toHaveAttribute("data-cv-toggle-row");
    expect(line.lastElementChild?.contains(select)).toBe(true);
    expect(line.lastElementChild?.contains(screen.getByText("Default shell"))).toBe(false);
    expect(line.contains(screen.getByText("For new local terminals."))).toBe(true);
  });

  it("SettingsRow control with buttons keeps a plain title, so a title click presses nothing", () => {
    const onClick = vi.fn();
    render(<SettingsRow title="Updates" control={<Button size="sm" onClick={onClick}>Check now</Button>} />);
    expect(screen.getByText("Updates").tagName).toBe("DIV");
    fireEvent.click(screen.getByText("Updates"));
    expect(onClick).not.toHaveBeenCalled();
  });

  it("SettingsRow children sit in the control column, or across the row when wide", () => {
    const view = render(
      <SettingsRow title="Font size" control={<span>14px</span>}>
        <span>slider</span>
      </SettingsRow>,
    );
    expect(screen.getByText("slider").parentElement!.className).toContain("max-w-105");
    view.rerender(
      <SettingsRow title="Font size" control={<span>14px</span>} wide>
        <span>slider</span>
      </SettingsRow>,
    );
    expect(screen.getByText("slider").parentElement!.className).not.toContain("max-w");
  });

  it("SettingsRow without a toggle shows the title, the description and the control", () => {
    render(
      <SettingsRow title="Idle lock" description="Lock after a while">
        <span>control</span>
      </SettingsRow>,
    );
    expect(screen.getByText("Idle lock").className).toContain("font-semibold");
    expect(screen.getByText("control")).toBeInTheDocument();
  });
});

describe("ToastCard", () => {
  it("keeps data-toast, shows title, message, actions and a close button", () => {
    const onAction = vi.fn();
    const onClose = vi.fn();
    render(
      <ToastCard
        type="success"
        toastId="t1"
        title="Saved"
        message="Your vault was saved."
        actions={[{ id: "open", label: "Open", onClick: onAction }]}
        progress={{ percent: 40 }}
        onClose={onClose}
      />,
    );
    const card = document.querySelector('[data-toast="t1"]') as HTMLElement;
    expect(card.className).toContain("max-w-[450px]");
    expect(screen.getByText("Saved").className).toContain("font-semibold");
    fireEvent.click(screen.getByRole("button", { name: "Open" }));
    expect(onAction).toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Dismiss" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("wraps its action row, draws an action's icon and eases the progress fill", () => {
    render(
      <ToastCard
        type="info"
        toastId="t2"
        title="Update Ready"
        actions={[
          { id: "a", label: "Restart Now", icon: "refresh", onClick: () => {} },
          { id: "b", label: "Later", onClick: () => {} },
        ]}
        progress={{ percent: 30 }}
      />,
    );
    const restart = screen.getByRole("button", { name: "Restart Now" });
    expect(restart.parentElement?.className.split(" ")).toContain("flex-wrap");
    expect(restart.querySelector("svg")).not.toBeNull();
    expect(screen.getByRole("button", { name: "Later" }).querySelector("svg")).toBeNull();
    const fill = document.querySelector('[data-toast="t2"] [style]') as HTMLElement;
    expect(fill.className.split(" ")).toEqual(expect.arrayContaining(["transition-[width]", "duration-150", "ease-linear"]));
  });
});
