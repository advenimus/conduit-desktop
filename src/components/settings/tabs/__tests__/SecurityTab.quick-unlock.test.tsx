import { beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import SecurityTab from "../SecurityTab";
import { useVaultStore } from "../../../../stores/vaultStore";

vi.mock("../AutoUnlockSetting", () => ({ default: () => null }));
vi.mock("../EncryptNotesSetting", () => ({ default: () => null }));
vi.mock("../../../sync/IdleLockSetting", () => ({ default: () => null }));

const tab = () => <SecurityTab settings={{} as never} setSettings={vi.fn()} onClose={vi.fn()} />;

function onPlatform(platform: NodeJS.Platform) {
  window.electron = { platform, invoke: vi.fn(async () => undefined), send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
}

beforeEach(() => {
  useVaultStore.setState({ biometricAvailable: true, biometricEnabled: false, isUnlocked: true, vaultType: "personal", checkBiometric: vi.fn(async () => undefined) });
});

describe("Quick Unlock in Settings, Security", () => {
  it("offers Windows Hello on Windows", () => {
    onPlatform("win32");
    render(tab());
    expect(screen.getByRole("switch", { name: "Quick Unlock" })).toBeTruthy();
    expect(screen.getByText("Use Windows Hello to unlock this vault")).toBeTruthy();
    expect(document.body.textContent).not.toMatch(/Touch ID|Apple Watch|keychain/);
  });

  it("says when Windows Hello is not available on Windows", () => {
    onPlatform("win32");
    useVaultStore.setState({ biometricAvailable: false });
    render(tab());
    expect(screen.getByText("Windows Hello is not available on this computer.")).toBeTruthy();
  });

  it("keeps the Touch ID words on macOS", () => {
    onPlatform("darwin");
    render(tab());
    expect(screen.getByText("Use Touch ID or Apple Watch to unlock this vault")).toBeTruthy();
  });

  it("has no Quick Unlock on Linux", () => {
    onPlatform("linux");
    render(tab());
    expect(screen.queryByRole("switch", { name: "Quick Unlock" })).toBeNull();
  });
});
