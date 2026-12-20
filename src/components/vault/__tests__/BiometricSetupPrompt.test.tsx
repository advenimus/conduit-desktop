import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";
import BiometricSetupPrompt from "../BiometricSetupPrompt";

function onPlatform(platform: NodeJS.Platform) {
  window.electron = { platform, invoke: vi.fn(async () => undefined), send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
}

describe("the Quick Unlock offer after a password unlock", () => {
  it("offers Windows Hello on Windows", () => {
    onPlatform("win32");
    render(<BiometricSetupPrompt onDismiss={vi.fn()} onAccept={vi.fn()} />);
    expect(screen.getByText("Unlock this vault faster next time with Windows Hello: your face, fingerprint or PIN.")).toBeTruthy();
  });

  it("offers Touch ID on macOS", () => {
    onPlatform("darwin");
    render(<BiometricSetupPrompt onDismiss={vi.fn()} onAccept={vi.fn()} />);
    expect(screen.getByText("Unlock this vault faster next time with Touch ID, Apple Watch, or your system password.")).toBeTruthy();
  });
});
