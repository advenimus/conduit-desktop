import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { openOrShowEntry } = await import("../entrySessions");
const { toast } = await import("../../components/common/Toast");
const { useEntryStore } = await import("../../stores/entryStore");
const { useSessionStore } = await import("../../stores/sessionStore");
const { useOpenSessionsStore } = await import("../../stores/openSessionsStore");
const { useLayoutStore, getAllLeaves } = await import("../../stores/layoutStore");
const { useTierStore } = await import("../../stores/tierStore");
const { useVaultStore } = await import("../../stores/vaultStore");
type Session = ReturnType<typeof useSessionStore.getState>["sessions"][number];
type OpenSession = ReturnType<typeof useOpenSessionsStore.getState>["sessions"][number];

const SSH = { id: "e1", name: "web-01", entry_type: "ssh", config: {} } as unknown as EntryMeta;

const tab = (over: Partial<Session> = {}): Session => ({ id: "s1", type: "ssh", title: "web-01", status: "connected", entryId: "e1", vaultId: "v1", ...over });
const record = (over: Partial<OpenSession> = {}): OpenSession => ({
  sessionId: "s1", name: "web-01", connectionType: "ssh", vault: { kind: "personal", vaultId: "v1" }, entryId: "e1", openedBy: { kind: "manual" }, takenOver: false, ...over,
});
const AGENT = { kind: "external_agent", name: "helper" } as const;

/** A tab the person is on, so going to another one is visible. */
const ELSEWHERE: Session = { id: "shell", type: "local_shell", title: "Terminal", status: "connected" };

function addTabs(...tabs: Session[]) {
  for (const t of [...tabs, ELSEWHERE]) useSessionStore.getState().addSession(t);
}

const shownTab = () => {
  const { root, focusedPaneId } = useLayoutStore.getState();
  return getAllLeaves(root).find((leaf) => leaf.id === focusedPaneId)?.activeSessionId;
};
const connects = () => invoke.mock.calls.filter(([cmd]) => cmd === "ssh_session_create").length;
const sshTabs = () => useSessionStore.getState().sessions.filter((s) => s.type === "ssh");

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (cmd: string) => (cmd === "ssh_session_create" ? "real-id" : null));
  useSessionStore.getState().clearAll();
  useOpenSessionsStore.setState({ sessions: [] });
  useTierStore.setState({ isEntryLocked: () => false } as never);
  useVaultStore.setState({ activeVaultId: "v1", openVaults: [] });
  useEntryStore.setState({ entries: [SSH] } as never);
});

describe("openOrShowEntry", () => {
  it("goes to the entry's open session instead of connecting again", async () => {
    addTabs(tab());
    useOpenSessionsStore.setState({ sessions: [record()] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(sshTabs()).toHaveLength(1);
    expect(shownTab()).toBe("s1");
  });

  it("goes to the person's own session before an agent's", async () => {
    addTabs(tab({ id: "agent-1", entryId: undefined, vaultId: undefined }), tab({ id: "mine" }));
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "agent-1", openedBy: AGENT }), record({ sessionId: "mine" })] });
    await openOrShowEntry("e1");
    expect(shownTab()).toBe("mine");
  });

  it("goes to the person's own tab before a chat's, when neither is in the session record yet", async () => {
    addTabs(tab({ id: "chats", chatId: "c1" }), tab({ id: "mine" }));
    await openOrShowEntry("e1");
    expect(shownTab()).toBe("mine");
  });

  it("goes to the person's own session before an agent's when neither has a tab yet", async () => {
    addTabs();
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "agent-1", openedBy: AGENT }), record({ sessionId: "mine" })] });
    await openOrShowEntry("e1");
    expect(shownTab()).toBe("mine");
  });

  it("gives a chat's session with no tab yet a tab under that chat", async () => {
    addTabs();
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "chats", openedBy: { kind: "chat", chatId: "c1", name: "Fix web-01" } })] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(sshTabs()).toEqual([expect.objectContaining({ id: "chats", chatId: "c1" })]);
    expect(useSessionStore.getState().activeSessionId).not.toBe("chats");
  });

  it("goes to a session recorded with no vault when no vault is in front", async () => {
    useVaultStore.setState({ activeVaultId: null });
    addTabs();
    useOpenSessionsStore.setState({ sessions: [record({ vault: null })] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(shownTab()).toBe("s1");
  });

  it("goes to a tab recorded with no vault when no vault is in front", async () => {
    useVaultStore.setState({ activeVaultId: null });
    addTabs(tab({ vaultId: null }));
    useOpenSessionsStore.setState({ sessions: [record({ vault: null })] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(shownTab()).toBe("s1");
  });

  it("reads a front vault the main process has not named yet as no vault", async () => {
    useVaultStore.setState({ activeVaultId: "unreported:/v/Home.conduit" });
    addTabs(tab({ vaultId: null }));
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(shownTab()).toBe("s1");
  });

  it("does not take a recorded session that is no connection for one to go to", async () => {
    addTabs();
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "other", connectionType: "command" })] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(1);
    expect(sshTabs().map((s) => s.id)).toEqual(["real-id"]);
  });

  it("goes to a live session before a dropped one, even the person's own", async () => {
    addTabs(tab({ id: "mine", status: "disconnected" }), tab({ id: "agent-1", entryId: undefined, vaultId: undefined }));
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "agent-1", openedBy: AGENT })] });
    await openOrShowEntry("e1");
    expect(shownTab()).toBe("agent-1");
    expect(connects()).toBe(0);
  });

  it("reconnects a dropped session in place when there is no other", async () => {
    addTabs(tab({ status: "disconnected", error: "Connection lost" }));
    await openOrShowEntry("e1");
    expect(connects()).toBe(1);
    expect(sshTabs()).toEqual([expect.objectContaining({ id: "real-id", status: "connected" })]);
    expect(shownTab()).toBe("real-id");
  });

  it("leaves a dropped session alone when the plan now locks its entry, instead of a tab stuck connecting", async () => {
    useTierStore.setState({ isEntryLocked: () => true } as never);
    addTabs(tab({ status: "disconnected", error: "Connection lost" }));
    await openOrShowEntry("e1");
    expect(sshTabs()).toEqual([expect.objectContaining({ id: "s1", status: "disconnected", error: "Connection lost" })]);
    expect(invoke).not.toHaveBeenCalledWith("terminal_close", expect.anything());
    expect(toast.error).toHaveBeenCalledWith("This entry is locked on your plan", expect.anything());
  });

  it("gives an open session with no tab yet its tab, and goes to it", async () => {
    addTabs();
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "agent-1", openedBy: AGENT })] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(sshTabs()).toEqual([expect.objectContaining({ id: "agent-1", entryId: "e1", vaultId: "v1", title: "web-01" })]);
    expect(shownTab()).toBe("agent-1");
  });

  it("goes to the tab of a first connect that is still running, instead of starting another", async () => {
    let answer: (id: string) => void = () => undefined;
    invoke.mockImplementation((cmd: string) =>
      cmd === "ssh_session_create" ? new Promise<string>((resolve) => (answer = resolve)) : Promise.resolve(null),
    );
    const first = openOrShowEntry("e1");
    await vi.waitFor(() => expect(connects()).toBe(1));
    const pendingId = sshTabs()[0].id;
    addTabs();
    await openOrShowEntry("e1");
    expect(connects()).toBe(1);
    expect(shownTab()).toBe(pendingId);
    answer("real-id");
    await first;
  });

  it("connects when the only session is of the same entry id in another vault", async () => {
    addTabs(tab({ vaultId: "v2" }));
    await openOrShowEntry("e1", "v1");
    expect(connects()).toBe(1);
  });

  it("matches a session of no named vault when no vault is in front", async () => {
    useVaultStore.setState({ activeVaultId: null });
    addTabs(tab({ vaultId: null }));
    await openOrShowEntry("e1");
    expect(connects()).toBe(0);
    expect(shownTab()).toBe("s1");
  });

  it("does not take the entry's info tab for a session", async () => {
    addTabs({ id: "dashboard::e1", type: "dashboard", title: "web-01", status: "connected", entryId: "e1", vaultId: "v1" });
    await openOrShowEntry("e1");
    expect(connects()).toBe(1);
  });

  it("connects rather than showing an agent's dropped tab, which cannot be reconnected", async () => {
    addTabs(tab({ id: "agent-1", status: "disconnected", entryId: undefined, vaultId: undefined }));
    useOpenSessionsStore.setState({ sessions: [record({ sessionId: "agent-1", openedBy: AGENT })] });
    await openOrShowEntry("e1");
    expect(connects()).toBe(1);
  });
});
