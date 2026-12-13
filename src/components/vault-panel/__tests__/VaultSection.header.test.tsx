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
  it("puts the trust mark, Team and Startup on the name's line, in that order, and the sync text on the line under it", () => {
    const { q, tags, notes, controls } = draw(TEAM, { startup: true, trusted: true, sync: { text: "Sync paused", attention: true } });
    const row = tags()!;
    expect(row.parentElement).toBe(q("[data-cv-vault-toggle]")!.parentElement);
    expect(row.textContent).toBe("TrustedTeamStartup");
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

  it("measures the name and tags as one container, and narrows the members button out of a tight header", () => {
    const { q } = draw(TEAM, { onSettings: () => {} });
    expect(q("[data-cv-vault-fit]")!.className).toContain("@container");
    expect(q("[data-cv-vault-head]")!.className).toContain("@container/vault-head");
    expect(q("[data-cv-vault-settings]")!.className).toMatch(/@max-\[[\d.]+rem\]\/vault-head:hidden/);
  });

  it("shows each word tag as its icon alone when space is tight, keeping the word for screen readers and the tooltip", () => {
    draw(TEAM, { startup: true, trusted: true });
    const cases = [
      [screen.getByRole("button", { name: /^Trusted/ }), "Trusted"],
      [screen.getByTitle(/^Team vault/), "Team"],
      [screen.getByTitle(/^Startup: opens when Conduit starts/), "Startup"],
    ] as const;
    for (const [tag, word] of cases) {
      expect(tag.querySelector("svg")).not.toBeNull();
      const words = [...tag.querySelectorAll("span")].filter((s) => s.textContent === word);
      expect(words).toHaveLength(1);
      expect(words[0].className).toMatch(/^@max-\[[\d.]+rem\]:sr-only$/);
    }
  });

  it("compacts sooner the more word tags there are, and never when there are none", () => {
    const widthOf = (props: Props, vault = HOME) => {
      const { q } = draw(vault, props);
      const word = q('[data-cv-vault-tags] span[class*="]:sr-only"]');
      const rem = word ? Number(/@max-\[([\d.]+)rem\]/.exec(word.className)![1]) : 0;
      document.body.innerHTML = "";
      return rem;
    };
    const one = widthOf({ startup: true });
    const two = widthOf({ startup: true, trusted: true });
    const three = widthOf({ startup: true, trusted: true }, TEAM);
    expect(widthOf({ onTrust: () => {} })).toBe(0);
    expect(one).toBeGreaterThan(0);
    expect(two).toBeGreaterThan(one);
    expect(three).toBeGreaterThan(two);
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
    expect(notes()!.className).toMatch(/\bpl-8\b/);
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

  it("draws every tag in one quiet style on the name's 20px line: 11px medium, no box, colour only on trust", () => {
    draw(TEAM, { startup: true, trusted: true });
    const trusted = screen.getByRole("button", { name: /^Trusted/ });
    const team = screen.getByTitle(/^Team vault/);
    const startup = screen.getByTitle(/^Startup: opens when Conduit starts/);
    for (const el of [trusted, team, startup]) {
      for (const cls of ["h-5", "leading-5", "text-meta", "font-medium", "rounded"]) expect(el.className.split(" ")).toContain(cls);
      expect(el.className).not.toMatch(/\bborder\b|\bbg-(?!hover)|font-semibold|text-badge/);
      expect(el.querySelector("svg")!.getAttribute("width")).toBe("12");
    }
    expect(trusted.className).toContain("text-link");
    for (const el of [team, startup]) expect(el.className).toContain("text-ink-muted");
  });

  it("draws Agents ask first as a small shield at the same height, with its words for screen readers and the tooltip", () => {
    draw(HOME, { startup: true, onTrust: () => {} });
    const ask = screen.getByRole("button", { name: "Agents ask first" });
    expect(ask.className.split(" ")).toContain("h-5");
    expect(ask.className).toContain("text-ink-muted");
    expect(ask.querySelector(".sr-only")!.textContent).toBe("Agents ask first");
    expect(ask.getAttribute("title")).toMatch(/Agents must ask you to unlock/);
  });
});
