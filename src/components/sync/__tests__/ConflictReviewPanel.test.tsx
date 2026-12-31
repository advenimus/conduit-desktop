import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, waitFor, cleanup, within, act } from "@testing-library/react";
import ConflictReviewPanel from "../ConflictReviewPanel";
import ConflictFieldRow from "../ConflictFieldRow";
import { useSyncStore } from "../../../stores/syncStore";
import { useVaultStore } from "../../../stores/vaultStore";
import type { ConflictGroup, FieldConflict, SyncStateResponse } from "../../../types/sync";

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

const hostField: FieldConflict = {
  key: { tbl: 1, rowId: "e1", reg: "host" },
  label: "Host",
  cls: "prompt",
  secret: false,
  versions: [
    { id: "v1", source: { kind: "device", deviceUuid: "a", deviceName: "MacBook" }, timeMs: 0, value: "10.0.0.5", masked: false, provisional: true, undecryptable: false, redacted: false, olderApp: false },
    { id: "v2", source: { kind: "device", deviceUuid: "b", deviceName: "iPhone" }, timeMs: 0, value: "10.0.0.9", masked: false, provisional: false, undecryptable: false, redacted: false, olderApp: false },
  ],
  staleRevert: false,
  keepBothOffered: false,
  invariantGuard: false,
  snoozeKey: "snooze-host",
};

const groups: ConflictGroup[] = [
  { row: { tbl: 1, rowId: "e1" }, title: "Prod server", items: [{ kind: "field", field: hostField }], snoozed: false },
  { row: { tbl: 1, rowId: "e2" }, title: "Old box", items: [], snoozed: true },
];

const syncState: SyncStateResponse = {
  enabled: true,
  killSwitch: false,
  vault: { lineageId: "L", path: "/v", fileName: "v", shared: true, engine: true },
  status: {
    lineageId: "L", fileName: "v", kind: "up-to-date", pauseReason: null, waiting: null, pendingPublish: false,
    unsyncedOps: 0, conflictCount: 2, lastSyncedMs: null, backoffUntilMs: null, sessionBadge: null,
    networkRoot: false, prompts: [], otherCopies: [],
  },
  deviceLimit: null,
  sideFiles: [],
  notices: [],
  pendingVaults: [],
  softLocked: false,
  ownership: null,
  deviceCap: null,
};

function handler(channel: string): Promise<unknown> {
  if (channel === "sync_list_conflicts") return Promise.resolve(groups);
  if (channel === "sync_resolve" || channel === "sync_snooze" || channel === "sync_resolve_group") return Promise.resolve({ conflictCount: 1 });
  return Promise.resolve(null);
}

beforeEach(() => {
  invoke.mockImplementation(handler);
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  useSyncStore.setState({ state: syncState, conflicts: groups, view: { kind: "review", row: null } });
  useVaultStore.setState({
    openVaults: [{ id: "L", kind: "personal", name: null, teamId: null, path: "/v", unlocked: true, lockedReason: null }],
    activeVaultId: "L",
  });
});

afterEach(() => {
  cleanup();
  invoke.mockReset();
});

describe("ConflictReviewPanel", () => {
  it("warns in its title only while there is something to review", () => {
    render(<ConflictReviewPanel initialRow={null} />);
    const title = screen.getByRole("heading", { name: "Review changes" });
    expect(title.parentElement!.querySelector(".text-warning")).not.toBeNull();
    act(() => useSyncStore.setState({ conflicts: [] }));
    expect(screen.getByText("Nothing to review")).toBeInTheDocument();
    expect(title.parentElement!.querySelector(".text-warning")).toBeNull();
  });

  it("lists items with snoozed ones last and shows the first item's versions", async () => {
    render(<ConflictReviewPanel initialRow={null} />);
    const items = screen.getAllByRole("button").map((b) => b.textContent ?? "");
    expect(items.findIndex((t) => t.includes("Prod server"))).toBeLessThan(items.findIndex((t) => t.includes("Old box")));
    expect(screen.getByText("10.0.0.9")).toBeInTheDocument();
    expect(screen.getByText("In use now")).toBeInTheDocument();
  });

  it("runs Keep newest for all as a bulk group resolution", async () => {
    render(<ConflictReviewPanel initialRow={null} />);
    fireEvent.click(screen.getByText("Keep newest for all"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("sync_resolve_group", { request: { kind: "bulk", choice: "keep-newest-all" }, lineageId: "L" }),
    );
  });

  it("opens on the requested row", () => {
    render(<ConflictReviewPanel initialRow={{ tbl: 1, rowId: "e2" }} />);
    expect(screen.getByText("Snoozed on this device. The newest version is in use.")).toBeInTheDocument();
  });
});

describe("ConflictFieldRow", () => {
  it("[Use this] resolves the field with that version", async () => {
    render(<ConflictFieldRow field={hostField} itemTitle="Prod server" />);
    fireEvent.click(screen.getAllByText("Use this")[1]);
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("sync_resolve", {
        request: { kind: "field", key: hostField.key, choice: { kind: "version", versionId: "v2" } },
        lineageId: "L",
      }),
    );
  });

  it("[Decide later] snoozes with the field's key", async () => {
    render(<ConflictFieldRow field={hostField} itemTitle="Prod server" />);
    fireEvent.click(screen.getByText("Decide later"));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("sync_snooze", { snoozeKey: "snooze-host", lineageId: "L" }));
  });

  it("[Enter a different value...] sends the typed value", async () => {
    render(<ConflictFieldRow field={hostField} itemTitle="Prod server" compact />);
    expect(screen.queryByText("Decide later")).toBeNull();
    fireEvent.click(screen.getByText("Enter a different value..."));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "10.0.0.7" } });
    fireEvent.click(screen.getByText("Save"));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("sync_resolve", {
        request: { kind: "field", key: hostField.key, choice: { kind: "value", value: "10.0.0.7" } },
        lineageId: "L",
      }),
    );
  });
});

describe("ConflictReviewPanel item identity", () => {
  const field = (reg: string, label: string, secret: boolean): FieldConflict => ({
    ...hostField,
    key: { tbl: 1, rowId: "e1", reg },
    label,
    secret,
    snoozeKey: `snooze-${reg}`,
    versions: hostField.versions.map((v) => ({ ...v, value: secret ? null : v.value, masked: secret })),
  });
  const host = field("host", "Host", false);
  const password = field("password", "Password", true);
  const username = field("username", "Username", false);
  const group = (fields: FieldConflict[]): ConflictGroup[] => [
    { row: { tbl: 1, rowId: "e1" }, title: "Prod server", items: fields.map((f) => ({ kind: "field" as const, field: f })), snoozed: false },
  ];
  const fieldBox = (label: string) => screen.getByText(label, { selector: "[data-cv-review-field-label]" }).closest("[data-cv-review-field]") as HTMLElement;
  const TYPED = "fake-typed-value-1";

  it("a field row given another field does not keep what was typed for the first", () => {
    const { rerender } = render(<ConflictFieldRow field={password} itemTitle="Prod server" />);
    fireEvent.click(screen.getByText("Enter a different value..."));
    fireEvent.change(fieldBox("Password").querySelector("input") as HTMLInputElement, { target: { value: TYPED } });

    rerender(<ConflictFieldRow field={username} itemTitle="Prod server" />);

    expect(Array.from(document.querySelectorAll("input, textarea")).map((i) => (i as HTMLInputElement).value)).not.toContain(TYPED);
    expect(screen.getByText("Enter a different value...")).toBeInTheDocument();
  });

  it("keeps a typed value with its own field when an earlier item in the group goes away", async () => {
    useSyncStore.setState({ conflicts: group([host, password, username]) });
    invoke.mockImplementation((channel) => (channel === "sync_list_conflicts" ? Promise.resolve(useSyncStore.getState().conflicts) : handler(channel)));
    render(<ConflictReviewPanel initialRow={null} />);

    fireEvent.click(within(fieldBox("Password")).getByText("Enter a different value..."));
    const typedInput = fieldBox("Password").querySelector("input") as HTMLInputElement;
    fireEvent.change(typedInput, { target: { value: TYPED } });

    act(() => useSyncStore.setState({ conflicts: group([password, username]) }));

    const usernameInputs = Array.from(fieldBox("Username").querySelectorAll("input, textarea")) as HTMLInputElement[];
    expect(usernameInputs.map((i) => i.value)).not.toContain(TYPED);
    expect(within(fieldBox("Username")).getByText("Enter a different value...")).toBeInTheDocument();
    const passwordInput = fieldBox("Password").querySelector("input") as HTMLInputElement | null;
    expect(passwordInput?.value).toBe(TYPED);
    expect(passwordInput?.type).toBe("password");
  });
});
