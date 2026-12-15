import { describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen } from "@testing-library/react";
import VaultSection from "../VaultSection";
import type { PanelVault } from "../panel-vaults";

const HOME: PanelVault = {
  key: "lin-home", vaultId: "lin-home", kind: "personal", name: "Home", path: "/v/Home.conduit",
  teamVaultId: null, state: "open", lockedReason: null, front: true,
};

function draw(vault: PanelVault, trusted: boolean, teamTrustAllowed = false) {
  const onTrust = vi.fn();
  const onRemoveTrust = vi.fn();
  const view = render(
    <VaultSection vault={vault} collapsed={false} onToggle={() => {}} onLock={() => {}} onUnlock={() => {}} trusted={trusted} teamTrustAllowed={teamTrustAllowed} onTrust={onTrust} onRemoveTrust={onRemoveTrust} />,
  );
  const slot = view.container.querySelector("[data-cv-vault-trust]")!;
  return { slot, onTrust, onRemoveTrust };
}

describe("a vault section's trust", () => {
  it("shows the Trusted badge, and one click on it ends trust", () => {
    const { slot, onRemoveTrust, onTrust } = draw(HOME, true);
    expect(slot.getAttribute("data-cv-vault-trust")).toBe("trusted");
    const badge = screen.getByRole("button", { name: /^Trusted/ });
    expect(badge.getAttribute("title")).toMatch(/Click to stop trusting it/);
    fireEvent.click(badge);
    expect(onRemoveTrust).toHaveBeenCalledTimes(1);
    expect(onTrust).not.toHaveBeenCalled();
  });

  it("draws Trusted as the vault's one coloured mark: an info Tag with the shield and word, no border", () => {
    draw(HOME, true);
    const badge = screen.getByRole("button", { name: /^Trusted/ });
    const tag = badge.firstElementChild as HTMLElement;
    expect(tag.className).toContain("text-info");
    expect(tag.className).not.toMatch(/\bborder\b/);
    expect(badge.className).not.toMatch(/\b(text|border)-accent\b/);
  });

  it("draws the untrusted state as a muted shield that says what agents do, not as a warning", () => {
    draw(HOME, false);
    const button = screen.getByRole("button", { name: "Agents ask first" });
    expect(button.className).toContain("text-ink-muted");
    expect(button.className).not.toMatch(/\b(text|bg|border)-(warning|danger)\b/);
    expect(button.getAttribute("title")).toMatch(/safe default/);
    expect(screen.queryByText(/Not trusted/)).toBeNull();
  });

  it("offers Agents ask first on an open personal vault, which asks to trust it", () => {
    const { slot, onTrust } = draw(HOME, false);
    expect(slot.getAttribute("data-cv-vault-trust")).toBe("untrusted");
    fireEvent.click(screen.getByRole("button", { name: "Agents ask first" }));
    expect(onTrust).toHaveBeenCalledTimes(1);
  });

  it("keeps the badge on a trusted vault that is locked, and removing still takes one click", () => {
    const { onRemoveTrust } = draw({ ...HOME, vaultId: null, state: "locked", front: false }, true);
    fireEvent.click(screen.getByRole("button", { name: /^Trusted/ }));
    expect(onRemoveTrust).toHaveBeenCalledTimes(1);
  });

  it("offers nothing on a locked, soft-locked or team vault that is not trusted", () => {
    const cases: PanelVault[] = [
      { ...HOME, vaultId: null, state: "locked" },
      { ...HOME, state: "unavailable", lockedReason: "open_elsewhere" },
      { ...HOME, key: "tv-1", vaultId: "tv-1", kind: "team", path: null, teamVaultId: "tv-1", name: "Northwind" },
    ];
    for (const vault of cases) {
      const { slot } = draw(vault, false);
      expect(slot.textContent).toBe("");
      expect(slot.getAttribute("data-cv-vault-trust")).toBe("");
      document.body.innerHTML = "";
    }
  });

  it("offers Not trusted on an open team vault only while its team admin allows agent trust", () => {
    const north: PanelVault = { ...HOME, key: "tv-1", vaultId: "tv-1", kind: "team", path: null, teamVaultId: "tv-1", name: "Northwind" };
    const { slot, onTrust } = draw(north, false, true);
    expect(slot.getAttribute("data-cv-vault-trust")).toBe("untrusted");
    fireEvent.click(screen.getByRole("button", { name: "Agents ask first" }));
    expect(onTrust).toHaveBeenCalledTimes(1);
    document.body.innerHTML = "";
    expect(draw({ ...north, vaultId: null, state: "locked" }, false, true).slot.textContent).toBe("");
  });
});
