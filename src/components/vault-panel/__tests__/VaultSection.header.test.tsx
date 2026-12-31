import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import VaultSection from "../VaultSection";
import type { PanelVault } from "../panel-vaults";

const HOME: PanelVault = {
  key: "lin-home", vaultId: "lin-home", kind: "personal", name: "Home", path: "/v/Home.conduit",
  teamVaultId: null, state: "open", lockedReason: null, front: true,
};
const TEAM: PanelVault = { ...HOME, key: "tv-1", vaultId: "tv-1", kind: "team", path: null, teamVaultId: "tv-1", name: "Northwind" };

type Props = Partial<React.ComponentProps<typeof VaultSection>>;

function draw(vault: PanelVault, props: Props = {}) {
  const onToggle = vi.fn();
  const view = render(
    <VaultSection vault={vault} collapsed={false} onToggle={onToggle} onLock={() => {}} onUnlock={() => {}} onMenu={() => {}} {...props} />,
  );
  const q = (css: string) => view.container.querySelector<HTMLElement>(css);
  return { view, q, onToggle, tags: () => q("[data-cv-vault-tags]"), notes: () => q("[data-cv-vault-notes]"), controls: () => q("[data-cv-vault-controls]")! };
}

describe("a vault section's header", () => {
  it("marks a team vault with a glyph before its name, puts the trust mark and Startup after it, and the sync text on the line under it", () => {
    const { q, tags, notes, controls } = draw(TEAM, { startup: true, trusted: true, sync: { text: "Sync paused", attention: true } });
    const row = tags()!;
    expect(row.parentElement).toBe(q("[data-cv-vault-toggle]")!.parentElement);
    expect(row.textContent).toBe("TrustedStartup");
    const glyph = q("[data-cv-vault-team]")!;
    expect(glyph.getAttribute("title")).toBe("Team vault");
    expect(glyph.className).toContain("text-ink-muted");
    expect(glyph.nextElementSibling?.nextElementSibling).toBe(q("[data-cv-vault-title]"));
    expect(row.textContent).not.toContain("Sync paused");
    expect(notes()!.textContent).toBe("Sync paused");
    expect(controls().textContent).toBe("");
    expect(controls().querySelector("[data-cv-vault-trust]")).toBeNull();
  });

  it("puts the soft-lock text on the line under the name", () => {
    const { notes, controls } = draw({ ...HOME, state: "unavailable", lockedReason: "open_elsewhere" });
    expect(notes()!.textContent).toContain("Open on another device");
    expect(controls().textContent).not.toContain("Open on another device");
  });

  it("keeps the name on one line, cut with an ellipsis and never broken mid-word, with the full name in the tooltip", () => {
    const long = { ...HOME, name: "Northwind Production Infrastructure Credentials" };
    const { q, tags } = draw(long, { startup: true, trusted: true });
    const title = q("[data-cv-vault-title]")!;
    expect(title.className).toContain("truncate");
    expect(title.className).not.toMatch(/wrap-anywhere|break-all|line-clamp/);
    expect(q("[data-cv-vault-toggle]")!.getAttribute("title")).toContain("Northwind Production Infrastructure Credentials");
    expect(tags()!.className).toContain("shrink-0");
    expect(tags()!.className).toContain("h-5");
    expect(tags()!.className).not.toContain("flex-wrap");
  });

  it("gives the name its room at rest: members and Agents ask first show only on hover or focus, the vault menu still has members", () => {
    const { q } = draw(TEAM, { onSettings: () => {}, onTrust: () => {}, teamTrustAllowed: true });
    // It never keeps a width of its own: in a narrow pane that pushed it under the tags.
    expect(q("[data-cv-vault-title]")).toHaveClass("min-w-0", "truncate");
    // On a wrapper: the buttons' own inline-flex would win over a hidden class on them.
    for (const el of [q("[data-cv-vault-settings]")!, screen.getByRole("button", { name: "Agents ask first" })]) {
      expect(el.className.split(" ")).not.toContain("hidden");
      expect(el.parentElement!.className.split(" ")).toEqual(["hidden", "group-hover:flex", "group-focus-within:flex"]);
    }
  });

  describe("tag words, measured against the name", () => {
    // jsdom has no layout: give the toggle, name and tags the widths a real panel would.
    function layout({ room, name, tagsFull }: { room: number; name: number; tagsFull: number }) {
      const proto = HTMLElement.prototype;
      const rect = vi.spyOn(proto, "getBoundingClientRect").mockImplementation(function (this: HTMLElement) {
        const box = (left: number, width: number) => ({ left, right: left + width, width, x: left, y: 0, top: 0, bottom: 20, height: 20, toJSON: () => ({}) }) as DOMRect;
        if (this.hasAttribute("data-cv-vault-toggle")) return box(0, 28 + room);
        if (this.hasAttribute("data-cv-vault-title")) return box(28, Math.min(name, room));
        if (this.hasAttribute("data-cv-vault-tags")) return box(0, this.hasAttribute("data-cv-vault-tags-compact") ? 40 : tagsFull);
        return box(0, 0);
      });
      const scroll = vi.spyOn(proto, "scrollWidth", "get").mockImplementation(function (this: HTMLElement) {
        return this.hasAttribute("data-cv-vault-title") ? name : 0;
      });
      return () => {
        rect.mockRestore();
        scroll.mockRestore();
      };
    }
    const words = () => ["Trusted", "Startup"].map((w) => screen.getByText(w));

    it("keeps the words beside a short name that fits", () => {
      const restore = layout({ room: 70, name: 60, tagsFull: 180 });
      const { tags } = draw(TEAM, { startup: true, trusted: true });
      restore();
      expect(tags()!.hasAttribute("data-cv-vault-tags-compact")).toBe(false);
      for (const w of words()) expect(w.className).not.toContain("sr-only");
    });

    it("keeps the words beside a long name that still shows about ten letters", () => {
      const restore = layout({ room: 120, name: 300, tagsFull: 180 });
      const { tags } = draw(TEAM, { startup: true, trusted: true });
      restore();
      expect(tags()!.hasAttribute("data-cv-vault-tags-compact")).toBe(false);
    });

    it("shows each tag as its icon alone once the name would be cut short, the word kept for screen readers and the tooltip", () => {
      const restore = layout({ room: 40, name: 300, tagsFull: 180 });
      const { tags } = draw(TEAM, { startup: true, trusted: true });
      restore();
      expect(tags()!.hasAttribute("data-cv-vault-tags-compact")).toBe(true);
      for (const w of words()) {
        expect(w.className).toBe("sr-only");
        expect(w.parentElement!.querySelector("svg")).not.toBeNull();
      }
      expect(screen.getByTitle(/^Startup: opens when Conduit starts/)).toBeTruthy();
    });
  });

  it("keeps Startup last, next to the controls, whatever the trust mark is", () => {
    for (const props of [{ trusted: true }, { onTrust: () => {} }, {}] as Props[]) {
      const { tags } = draw(HOME, { startup: true, ...props });
      expect(tags()!.lastElementChild!.textContent).toBe("Startup");
      document.body.innerHTML = "";
    }
  });

  it("keeps only fixed-size controls on the right: settings, the more button and the lock", () => {
    const { controls } = draw(TEAM, { startup: true, trusted: true, onSettings: () => {} });
    const buttons = [...controls().querySelectorAll("button")].map((b) => b.getAttribute("aria-label"));
    expect(buttons).toEqual(["Members and access: Northwind", "More actions: Northwind", "Lock Northwind"]);
    expect(controls().textContent).toBe("");
  });

  it("takes the more button out of a row at rest, so a locked vault's name runs up to Unlock", () => {
    const { controls } = draw({ ...HOME, vaultId: null, state: "locked" }, { onMenu: () => {} });
    const slot = controls().querySelector("[data-cv-vault-more-slot]")!;
    expect(slot).toHaveClass("hidden", "group-hover:flex", "group-focus-within:flex");
    expect(slot.querySelector("[data-cv-vault-more]")!.className).not.toMatch(/opacity-0/);
  });

  it("keeps the same right controls whatever the trust text is", () => {
    const html = (props: Props) => {
      const { controls } = draw(HOME, props);
      const out = controls().innerHTML;
      document.body.innerHTML = "";
      return out;
    };
    const trusted = html({ trusted: true });
    expect(html({ trusted: false, onTrust: () => {} })).toBe(trusted);
    expect(html({})).toBe(trusted);
  });

  it("draws no note line when there is nothing to say, and still leaves the empty trust marker", () => {
    const { notes, q } = draw(HOME, { startup: true });
    expect(notes()).toBeNull();
    expect(q("[data-cv-vault-trust]")!.getAttribute("data-cv-vault-trust")).toBe("");
  });

  it("indents the note line to line up with the name", () => {
    const { notes } = draw(HOME, { note: "Changes not yet synced" });
    expect(notes()!.textContent).toBe("Changes not yet synced");
    expect(notes()!.className).toMatch(/\bpl-7\b/);
  });

  it("gives a note a line of its own under the name and the controls, so a button that appears there neither squeezes nor moves anything", () => {
    for (const vault of [HOME, { ...HOME, vaultId: null, state: "locked" }, { ...HOME, state: "unavailable", lockedReason: "open_elsewhere" }] as PanelVault[]) {
      const { q, notes, controls } = draw(vault, { note: "Changes not yet synced" });
      expect([...q("[data-cv-vault-head]")!.children]).toEqual([q("[data-cv-vault-fit]"), notes(), controls()]);
      expect(notes()).toHaveClass("row-start-2", "col-span-2");
      expect(controls()).toHaveClass("row-start-1", "col-start-2");
      document.body.innerHTML = "";
    }
  });

  it("takes no room for a note that turns out to say nothing", () => {
    const { notes } = draw({ ...HOME, vaultId: null, state: "locked" }, { note: <></> });
    expect(notes()).toBeEmptyDOMElement();
    expect(notes()).toHaveClass("empty:hidden");
  });

  it("puts the counts under the name of an open vault, in the button that opens and closes it", () => {
    const { q } = draw(HOME, { count: <span data-cv-vault-count="">19 entries</span> });
    const count = q("[data-cv-vault-count]")!;
    expect(count.closest("[data-cv-vault-toggle]")).not.toBeNull();
    expect(q("[data-cv-vault-toggle]")!.parentElement).toHaveClass("min-h-11");
    document.body.innerHTML = "";
    const locked = draw({ ...HOME, vaultId: null, state: "locked" }, { count: <span data-cv-vault-count="">19 entries</span> });
    expect(locked.q("[data-cv-vault-count]")).toBeNull();
    expect(locked.q("[data-cv-vault-toggle]")!.parentElement).toHaveClass("min-h-7");
  });

  it("never nests a button in a button", () => {
    const { view } = draw(TEAM, { startup: true, trusted: true, onTrust: () => {}, onSettings: () => {} });
    expect(view.container.querySelectorAll("button button")).toHaveLength(0);
    document.body.innerHTML = "";
    expect(draw(HOME, { onTrust: () => {} }).view.container.querySelectorAll("button button")).toHaveLength(0);
  });

  it("does not toggle the vault when a tag is clicked, and does when the name is", () => {
    const { onToggle, tags } = draw(HOME, { startup: true, trusted: true, onRemoveTrust: () => {} });
    expect(tags()!.closest("[data-cv-vault-toggle]")).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: /^Trusted/ }));
    fireEvent.click(screen.getByText("Startup"));
    expect(onToggle).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText("Home"));
    expect(onToggle).toHaveBeenCalledTimes(1);
  });

  it("draws every tag as a Tag on the name's 20px line: meta, tint fill, colour only on trust", () => {
    draw(TEAM, { startup: true, trusted: true });
    const trusted = screen.getByRole("button", { name: /^Trusted/ }).firstElementChild as HTMLElement;
    const startup = screen.getByTitle(/^Startup: opens when Conduit starts/);
    for (const el of [trusted, startup]) {
      for (const cls of ["min-h-5", "text-meta", "rounded"]) expect(el.className.split(" ")).toContain(cls);
      expect(el.className).not.toMatch(/font-semibold/);
      expect(el.querySelector("svg")!.getAttribute("width")).toBe("12");
    }
    expect(trusted.className).toContain("text-info");
    expect(startup.className).toContain("text-ink-secondary");
  });

  it("draws Agents ask first as a small shield button, with its words for screen readers and the tooltip", () => {
    draw(HOME, { startup: true, onTrust: () => {} });
    const ask = screen.getByRole("button", { name: "Agents ask first" });
    expect(ask.className.split(" ")).toContain("size-6");
    expect(ask.className).toContain("text-ink-muted");
    expect(ask.getAttribute("title")).toMatch(/Agents must ask you to unlock/);
  });
});
