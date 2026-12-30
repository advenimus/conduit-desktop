/** Opening an entry from the store: the tab each kind gets, one connect at a time, and what is said when it cannot open. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { toast } = await import("../../components/common/Toast");
const { useEntryStore } = await import("../entryStore");
const { useSessionStore } = await import("../sessionStore");
const { useTierStore } = await import("../tierStore");

const entry = (entry_type: string) => ({ id: "e1", name: "box", entry_type, host: "box.local", config: {} }) as unknown as EntryMeta;
const tabs = () => useSessionStore.getState().sessions;

function store(entryType: string) {
  useEntryStore.setState({ entries: [entry(entryType)], folders: [] } as never);
  return useEntryStore.getState();
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockImplementation(async (command: string) => {
    if (command === "rdp_connect") return { sessionId: "e1", width: 800, height: 600 };
    return command.endsWith("_session_create") ? "real-id" : null;
  });
  vi.mocked(toast.error).mockClear();
  vi.spyOn(console, "error").mockImplementation(() => undefined);
  useSessionStore.setState({ sessions: [], activeSessionId: null });
  useTierStore.setState({ isEntryLocked: () => false } as never);
});

describe("opening an entry", () => {
  it.each([
    ["ssh", "real-id", "connected"],
    ["web", "real-id", "connected"],
    ["vnc", "e1", "connected"],
    ["rdp", "e1", "connected"],
    ["command", "e1", "connecting"],
    ["document", "e1", "connected"],
  ])("gives a %s entry a tab of its kind", async (type, id, status) => {
    await store(type).openEntry("e1");

    await vi.waitFor(() => expect(tabs()).toEqual([expect.objectContaining({ id, type, status, entryId: "e1" })]));
  });

  it("connects once when it is asked twice before the first answer", async () => {
    const { openEntry } = store("ssh");

    await Promise.all([openEntry("e1"), openEntry("e1")]);

    expect(invoke.mock.calls.filter(([command]) => command === "ssh_session_create")).toHaveLength(1);
    expect(tabs().map((s) => s.id)).toEqual(["real-id"]);
  });

  it("says the connection failed when the failure carries no words", async () => {
    invoke.mockImplementation(async (command: string) => {
      if (command === "ssh_session_create") throw new Error("");
      return null;
    });

    await store("ssh").openEntry("e1");

    expect(tabs()).toEqual([expect.objectContaining({ status: "disconnected", error: "Connection failed" })]);
  });

  it("says a locked entry is locked when it is opened with a chosen credential, and opens nothing", async () => {
    useTierStore.setState({ isEntryLocked: () => true } as never);

    await store("ssh").openEntryWithCredential("e1", "c1");

    expect(toast.error).toHaveBeenCalledWith("This entry is locked on your plan", expect.anything());
    expect(tabs()).toEqual([]);
    expect(invoke).not.toHaveBeenCalledWith("ssh_session_create", expect.anything());
  });
});
