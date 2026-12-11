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
  return { view, q, onToggle, tags: () => q("[data-cv-vault-tags]"), controls: () => q("[data-cv-vault-controls]")! };
}

describe("a vault section's header", () => {
  it("puts Startup, Team, the trust mark, the sync text and the soft-lock text in the tag row under the name", () => {
    const { tags, controls } = draw(TEAM, { startup: true, trusted: true, sync: { text: "Sync paused", attention: true } });
    const row = tags()!;
    expect(row.textContent).toContain("Startup");
    expect(row.textContent).toContain("Team");
    expect(row.textContent).toContain("Trusted");
    expect(row.textContent).toContain("Sync paused");
    expect(controls().textContent).toBe("");
    expect(controls().querySelector("[data-cv-vault-trust]")).toBeNull();
  });

  it("puts the soft-lock text in the tag row", () => {
    const { tags, controls } = draw({ ...HOME, state: "unavailable", lockedReason: "open_elsewhere" });
    expect(tags()!.textContent).toContain("Open on another device");
    expect(controls().textContent).not.toContain("Open on another device");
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

  it("draws no tag row when there is nothing to tag, and still leaves the empty trust marker", () => {
    const { tags, q } = draw(HOME);
    expect(tags()).toBeNull();
    expect(q("[data-cv-vault-trust]")!.getAttribute("data-cv-vault-trust")).toBe("");
  });

  it("draws the tag row for the Startup tag alone, indented to line up with the name", () => {
    const { tags } = draw(HOME, { startup: true });
    expect(tags()!.textContent).toBe("Startup");
    expect(tags()!.className).toContain("pl-[50px]");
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

  it("draws Agents ask first at the same height and type size", () => {
    draw(HOME, { startup: true, onTrust: () => {} });
    const ask = screen.getByRole("button", { name: "Agents ask first" });
    expect(ask.className).toContain("h-4");
    expect(ask.className).toContain("text-badge");
  });
});
