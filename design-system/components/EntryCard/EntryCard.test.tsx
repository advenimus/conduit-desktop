import { createRef } from "react";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { EntryCard, EntryChip, IconButton } from "../..";
import { ownFocusLook } from "../../test/focusRing";

afterEach(cleanup);

const chip = <EntryChip type="ssh" />;

describe("EntryCard", () => {
  it("is one button with the name and the address, and takes what a button takes", () => {
    const onClick = vi.fn();
    const ref = createRef<HTMLButtonElement>();
    render(<EntryCard ref={ref} name="web-01" description="10.0.10.11" chip={chip} onClick={onClick} data-cv-hook="x" />);
    const card = screen.getByRole("button", { name: /web-01.*10\.0\.10\.11/ });
    expect(ref.current).toBe(card);
    expect(card).toHaveAttribute("type", "button");
    expect(card).toHaveAttribute("data-cv-hook", "x");
    fireEvent.click(card);
    expect(onClick).toHaveBeenCalledTimes(1);
  });

  it("keeps its actions out of the button, so pressing one does not open the entry", () => {
    const onClick = vi.fn();
    const onInfo = vi.fn();
    render(<EntryCard name="web-01" chip={chip} onClick={onClick} actions={<IconButton size="sm" icon="infoCircle" label="View info" onClick={onInfo} />} />);
    const info = screen.getByRole("button", { name: "View info" });
    expect(info.parentElement?.closest("button")).toBeNull();
    fireEvent.click(info);
    expect(onInfo).toHaveBeenCalledTimes(1);
    expect(onClick).not.toHaveBeenCalled();
  });

  it("shows its actions for the pointer and the keyboard, over the words and never in their way", () => {
    render(<EntryCard name="web-01" chip={chip} actions={<IconButton size="sm" icon="key" label="Copy password" />} />);
    const slot = screen.getByRole("button", { name: "Copy password" }).parentElement as HTMLElement;
    expect([...slot.classList]).toEqual(expect.arrayContaining(["absolute", "opacity-0", "group-hover/entry:opacity-100", "group-focus-within/entry:opacity-100"]));
  });

  it("lets a click between and beside the actions through to the card", () => {
    render(<EntryCard name="web-01" chip={chip} actions={<IconButton size="sm" icon="key" label="Copy password" />} />);
    expect(screen.getByRole("button", { name: "Copy password" }).parentElement).toHaveClass("pointer-events-none", "[&>button]:pointer-events-auto");
  });

  it("className places the card, and the ring is outside, where the line cannot hide it", () => {
    const { container } = render(<EntryCard name="web-01" chip={chip} className="col-span-2" />);
    expect(container.firstElementChild).toHaveClass("col-span-2");
    expect(ownFocusLook(screen.getByRole("button"))).toBe("outside");
  });
});
