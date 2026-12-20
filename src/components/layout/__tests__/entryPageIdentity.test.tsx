import { Profiler } from "react";
import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { act, cleanup, render, screen } from "@testing-library/react";
import LayoutRenderer from "../LayoutRenderer";
import { DragProvider } from "../DragContext";
import { useSessionStore } from "../../../stores/sessionStore";
import { useLayoutStore, type LayoutNode } from "../../../stores/layoutStore";
import { useShellStore } from "../../../stores/shellStore";
import { useEntryStore } from "../../../stores/entryStore";
import { useSyncStore } from "../../../stores/syncStore";
import { entryInfoSessionId } from "../../../lib/dashboardSessions";
import { entry } from "../../dashboard/__tests__/fixtures";
import type { ConflictGroup, FieldConflict } from "../../../types/sync";

vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => undefined),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn(() => () => undefined),
}));
vi.mock("../../../utils/contextMenu", () => ({ showContextMenu: vi.fn(async () => null) }));
vi.mock("../../dashboard/DashboardOverview", () => ({ default: () => <div data-testid="home-overview" /> }));

const TOTP: Record<string, string> = { a: "111111", b: "222222" };
const pendingB = vi.hoisted(() => ({ release: null as null | (() => void) }));
vi.mock("../../../lib/vaultInvoke", () => ({
  vaultInvoke: vi.fn(async (channel: string, args: { id: string }) =>
    channel === "entry_totp_code" ? { code: TOTP[args.id], remainingSeconds: 20, period: 30 } : null,
  ),
}));

const A = entry({ id: "a", name: "Alpha", entry_type: "ssh", host: "alpha.example.test", username: "ops" });
const B = entry({ id: "b", name: "Bravo", entry_type: "ssh", host: "bravo.example.test", username: "ops" });

const hostConflict: FieldConflict = {
  key: { tbl: 1, rowId: "a", reg: "host" },
  label: "Host",
  cls: "prompt",
  secret: false,
  versions: [
    { id: "v1", source: { kind: "device", deviceUuid: "d1", deviceName: "Laptop" }, timeMs: 0, value: "alpha-1.example.test", masked: false, provisional: true, undecryptable: false, redacted: false, olderApp: false },
    { id: "v2", source: { kind: "device", deviceUuid: "d2", deviceName: "Phone" }, timeMs: 0, value: "alpha-2.example.test", masked: false, provisional: false, undecryptable: false, redacted: false, olderApp: false },
  ],
  staleRevert: false,
  keepBothOffered: false,
  invariantGuard: false,
  snoozeKey: "snooze-a-host",
};
const conflicts: ConflictGroup[] = [{ row: { tbl: 1, rowId: "a" }, title: "Alpha", items: [{ kind: "field", field: hostConflict }], snoozed: false }];

function detail(meta: typeof A) {
  return { ...meta, has_password: true, has_private_key: false, has_totp: true, config: { totp_issuer: `Issuer ${meta.name}` } };
}

function showOnly(sessionId: string, entryId: string, title: string) {
  useSessionStore.setState({ sessions: [{ id: sessionId, type: "dashboard", title, status: "connected", entryId }] });
  useLayoutStore.setState({ root: { type: "leaf", id: "pane-a", sessionIds: [sessionId], activeSessionId: sessionId } as LayoutNode, focusedPaneId: "pane-a" });
}

beforeEach(() => {
  useShellStore.setState({ chatsOpen: false });
  useSyncStore.setState({ conflicts });
  useEntryStore.setState({
    entries: [A, B],
    hiddenEntries: [],
    folders: [],
    selectedEntryId: null,
    getEntry: vi.fn((id: string) =>
      id === "b" ? new Promise((resolve) => (pendingB.release = () => resolve(detail(B)))) : Promise.resolve(detail(A)),
    ),
    resolveCredential: vi.fn(async () => null),
  } as never);
});

afterEach(cleanup);

describe("an entry's info page", () => {
  it("shows the next entry with nothing from the one before: no code, issuer or conflict rows", async () => {
    const commits: string[] = [];
    const tree = () => (
      <Profiler id="pane" onRender={() => commits.push(document.body.textContent ?? "")}>
        <DragProvider>
          <LayoutRenderer node={useLayoutStore.getState().root} />
        </DragProvider>
      </Profiler>
    );
    showOnly(entryInfoSessionId("a"), "a", "Alpha");
    const { rerender } = render(tree());
    await screen.findByText("111 111");
    expect(screen.getByText("Issuer Alpha")).toBeTruthy();
    expect(screen.getAllByText("Use this").length).toBeGreaterThan(0);

    commits.length = 0;
    act(() => showOnly(entryInfoSessionId("b"), "b", "Bravo"));
    rerender(tree());
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Bravo");
    await act(async () => new Promise((r) => setTimeout(r, 20)));
    await act(async () => pendingB.release?.());
    await screen.findByText("222 222");
    expect(screen.getByText("Issuer Bravo")).toBeTruthy();

    const fromAlpha = ["111 111", "Issuer Alpha", "alpha-2.example.test", "Use this"];
    expect(commits.length).toBeGreaterThan(0);
    expect(commits.filter((text) => fromAlpha.some((t) => text.includes(t)))).toEqual([]);
  });
});
