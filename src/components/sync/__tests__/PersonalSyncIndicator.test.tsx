import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PersonalSyncIndicator from "../PersonalSyncIndicator";
import { useSyncStore } from "../../../stores/syncStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { SyncStateResponse, SyncStatus } from "../../../types/sync";

beforeEach(() => {
  window.electron = { platform: "darwin", invoke: vi.fn(async () => null), send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useVaultStore.setState({ vaultType: "personal" });
});
afterEach(cleanup);

function syncIs(kind: SyncStatus["kind"]) {
  const status = { kind, conflictCount: 0, prompts: [], waiting: null } as unknown as SyncStatus;
  useSyncStore.setState({ state: { softLocked: false, killSwitch: false, pendingVaults: [], status } as unknown as SyncStateResponse });
}

it("turns a plain element around the icon while syncing, and stands still once up to date", () => {
  syncIs("syncing");
  const { container, rerender } = render(<PersonalSyncIndicator />);
  const turning = container.querySelector(".animate-spin");
  expect(turning).toBeInstanceOf(HTMLElement);
  expect(screen.getByRole("button")).toContainElement(turning as HTMLElement);

  syncIs("up-to-date");
  rerender(<PersonalSyncIndicator />);
  expect(container.querySelector(".animate-spin")).toBeNull();
  expect(container.querySelector("svg")).not.toBeNull();
});
