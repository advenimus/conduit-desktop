import { describe, it, expect, vi, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup } from "@testing-library/react";
import { ToastCard } from "../..";
import { HandIcon } from "../../icons";

afterEach(cleanup);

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

  it("asks with the hand of an approval card, not with the triangle of trouble", () => {
    const drawing = (type: "waiting" | "warning") => {
      const { container, unmount } = render(<ToastCard type={type} title="The shop feels slow today needs you" />);
      const svg = container.querySelector("svg") as SVGElement;
      const drawn = { color: svg.closest(".text-warning") !== null, shape: svg.innerHTML };
      unmount();
      return drawn;
    };
    const hand = render(<HandIcon size={16} />).container.querySelector("svg")!.innerHTML;
    expect(drawing("waiting")).toEqual({ color: true, shape: hand });
    expect(drawing("warning").shape).not.toBe(hand);
  });

  it("fills one button at most, the first that asks for it", () => {
    const noop = () => {};
    render(
      <ToastCard
        type="info"
        title="Saved"
        actions={[
          { id: "a", label: "Later", onClick: noop },
          { id: "b", label: "Open", variant: "primary", onClick: noop },
          { id: "c", label: "Undo", variant: "primary", onClick: noop },
        ]}
      />,
    );
    const filled = screen.getAllByRole("button").filter((button) => button.className.split(" ").includes("bg-btn-primary"));
    expect(filled.map((button) => button.textContent)).toEqual(["Open"]);
  });

  it("cuts a long message after five lines and keeps all of it in the tooltip", () => {
    const answer = "The server closed the connection. ".repeat(12);
    render(<ToastCard type="error" title="Could not connect" message={answer} />);
    const message = document.querySelector("p.line-clamp-5") as HTMLElement;
    expect(message.title).toBe(answer);
    expect(screen.getByText("Could not connect").hasAttribute("title")).toBe(false);
  });

  it("floats on one line and one shadow, and breaks a long word rather than growing", () => {
    render(<ToastCard type="info" toastId="t3" title="Saved" />);
    const card = document.querySelector('[data-toast="t3"]') as HTMLElement;
    const names = card.className.split(" ");
    expect(names).toEqual(expect.arrayContaining(["bg-overlay", "rounded-lg", "border-overlay-line", "shadow-overlay"]));
    expect(names.some((name) => name.startsWith("ring-"))).toBe(false);
    expect(screen.getByText("Saved").parentElement?.className.split(" ")).toContain("wrap-break-word");
  });

  it("runs the progress line on under Dismiss, and only then past its column", () => {
    const progress = { percent: 48, leftLabel: "File 10/12: Downloading", rightLabel: "121 MB / 250 MB, 12 MB/s" };
    const line = () => (screen.getByRole("progressbar").parentElement as HTMLElement).className.split(" ");
    const { rerender } = render(<ToastCard type="info" title="Downloading" progress={progress} onClose={() => {}} />);
    expect(line()).toContain("-mr-7.5");
    rerender(<ToastCard type="info" title="Downloading" progress={progress} />);
    expect(line()).not.toContain("-mr-7.5");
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
    expect(screen.getByRole("progressbar", { name: "Update Ready" })).toHaveAttribute("aria-valuenow", "30");
    const fill = document.querySelector('[data-toast="t2"] [style]') as HTMLElement;
    expect(fill.className.split(" ")).toEqual(expect.arrayContaining(["transition-[width]", "ease-linear"]));
    // The speed is the theme's, which is nothing under reduced motion.
    expect(fill.className).not.toContain("duration-");
  });
});
