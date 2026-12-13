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

  it("lets a long name wrap beside the tags, which stay on its first line and never wrap under it", () => {
    const { q, tags } = draw(HOME, { startup: true, trusted: true });
    expect(q("[data-cv-vault-title]")!.className).toContain("line-clamp-2");
    expect(tags()!.className).toContain("shrink-0");
    expect(tags()!.className).toContain("h-5");
    expect(tags()!.className).not.toContain("flex-wrap");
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
    expect(notes()!.className).toContain("pl-[50px]");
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

  it("draws the trust mark at the Startup badge's height and type size", () => {
    draw(HOME, { startup: true, trusted: true });
    const startup = screen.getByText("Startup");
    const trusted = screen.getByRole("button", { name: /^Trusted/ });
    expect(startup.className).toContain("min-h-4");
    expect(trusted.className).toContain("h-4");
    for (const el of [startup, trusted]) expect(el.className).toContain("text-badge");
  });

  it("draws Agents ask first as a small shield at the same height, with its words for screen readers and the tooltip", () => {
    draw(HOME, { startup: true, onTrust: () => {} });
    const ask = screen.getByRole("button", { name: "Agents ask first" });
    expect(ask.className).toContain("h-4");
    expect(ask.querySelector(".sr-only")!.textContent).toBe("Agents ask first");
    expect(ask.getAttribute("title")).toMatch(/Agents must ask you to unlock/);
  });
});
