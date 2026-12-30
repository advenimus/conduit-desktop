import { describe, expect, it } from "vitest";
import { render } from "@testing-library/react";
import VaultSection from "../VaultSection";
import type { PanelVault } from "../panel-vaults";

const HOME: PanelVault = {
  key: "lin-home", vaultId: "lin-home", kind: "personal", name: "Home", path: "/v/Home.conduit",
  teamVaultId: null, state: "open", lockedReason: null, front: true,
};

function draw(vault: PanelVault, collapsed = false) {
  const view = render(
    <VaultSection vault={vault} collapsed={collapsed} onToggle={() => {}} onLock={() => {}} onUnlock={() => {}}>
      <div data-testid="tree">tree</div>
    </VaultSection>,
  );
  return view.container.querySelector<HTMLElement>("[data-cv-vault-body]");
}

describe("a vault section's body", () => {
  it("lays the tree on a sheet on the vault's tray", () => {
    const body = draw(HOME)!;
    expect(body).toHaveAttribute("data-tray-sheet");
    expect(body).toHaveClass("bg-sheet");
    expect(body.parentElement).toHaveClass("bg-tray");
    expect(body.querySelector("[data-testid=tree]")).not.toBeNull();
  });

  it("is only the tray while the vault is collapsed or locked", () => {
    expect(draw(HOME, true)).toBeNull();
    expect(draw({ ...HOME, state: "locked" })).toBeNull();
  });
});
