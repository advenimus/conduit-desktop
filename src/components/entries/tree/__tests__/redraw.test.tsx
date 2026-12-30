import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";
import EntryTree from "../../EntryTree";
import { useEntryStore } from "../../../../stores/entryStore";
import { useOpenSessionsStore } from "../../../../stores/openSessionsStore";
import { useTierStore } from "../../../../stores/tierStore";
import { useVaultStore } from "../../../../stores/vaultStore";
import type { EntryMeta } from "../../../../types/entry";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

const chips = vi.hoisted(() => ({ drawn: 0 }));
vi.mock("../../EntryTypeChip", () => ({
  default: () => {
    chips.drawn += 1;
    return null;
  },
}));

const ENTRIES = Array.from({ length: 40 }, (_, i) => ({ id: `e${i}`, name: `web-${i}`, entry_type: "ssh", folder_id: null, sort_order: i, is_favorite: false, host: "10.0.0.1" })) as unknown as EntryMeta[];
const row = (i: number) => screen.getByText(`web-${i}`).closest("[role=treeitem]")!;

const dragOver = (i: number) => fireEvent.dragOver(row(i), { dataTransfer: { dropEffect: "none", types: [] } });

/** How many rows draw again while `step` runs. */
function drawnBy(step: () => void): number {
  chips.drawn = 0;
  act(step);
  return chips.drawn;
}

beforeEach(() => {
  vi.stubGlobal("electron", { invoke: vi.fn(async () => null), on: vi.fn(() => () => undefined) });
  useVaultStore.setState({ vaultType: "personal", activeVaultId: "v1" } as never);
  useTierStore.setState({ lockedEntryIds: new Set(), maxConnections: -1 } as never);
  useEntryStore.setState({ entries: ENTRIES, hiddenEntries: [], folders: [], byVault: {}, shownVaultId: null, selectedEntryIds: new Set(), selectionVaultId: null } as never);
  useOpenSessionsStore.setState({ sessions: [] });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("what makes a tree's rows draw again", () => {
  it("a drag over the rows: the one it leaves and the one it is on", async () => {
    render(<EntryTree />);
    await act(async () => undefined);
    expect(drawnBy(() => void dragOver(3))).toBe(1);
    expect(drawnBy(() => void dragOver(3))).toBe(0);
    expect(drawnBy(() => void dragOver(4))).toBe(2);
  });

  it("a session that opens: its entry's row", async () => {
    render(<EntryTree />);
    await act(async () => undefined);
    const session = { sessionId: "s1", name: "web-5", connectionType: "ssh", vault: { vaultId: "v1", name: "Acme" }, entryId: "e5", openedBy: { kind: "manual" }, takenOver: false };
    expect(drawnBy(() => useOpenSessionsStore.setState({ sessions: [session] } as never))).toBe(1);
  });

  it("a rename: its own row, and none while typing", async () => {
    render(<EntryTree />);
    await act(async () => undefined);
    act(() => void fireEvent.keyDown(row(2), { key: "F2" }));
    const field = screen.getByRole("textbox", { name: "Rename web-2" });
    expect(drawnBy(() => void fireEvent.change(field, { target: { value: "web-two" } }))).toBe(0);
  });
});
