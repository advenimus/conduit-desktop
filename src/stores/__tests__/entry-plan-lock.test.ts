import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args), listen: vi.fn(async () => () => undefined) }));
const toast = vi.hoisted(() => ({ error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() }));
vi.mock("../../components/common/Toast", () => ({ toast }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { useEntryStore } = await import("../entryStore");
const { useTierStore } = await import("../tierStore");
const { useAuthStore } = await import("../authStore");

const ssh = { id: "a1", name: "nas-01", entry_type: "ssh", host: "nas-01.lan", folder_id: null, parent_entry_id: null, config: {} } as unknown as EntryMeta;

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(null);
  toast.error.mockReset();
  useEntryStore.setState({ entries: [ssh], folders: [] } as never);
  useAuthStore.setState({ authMode: "authenticated" } as never);
});

describe("a plan stops what the person just tried", () => {
  it("opening a locked entry says so with a See plans action", async () => {
    useTierStore.setState({ isEntryLocked: () => true, canCreateEntry: () => true, maxConnections: 1 } as never);
    await useEntryStore.getState().openEntry("a1");
    expect(toast.error).toHaveBeenCalledTimes(1);
    const [title, options] = toast.error.mock.calls[0] as [string, { actions: { label: string }[] }];
    expect(title).toBe("This entry is locked on your plan.");
    expect(options.actions.map((a) => a.label)).toEqual(["See plans"]);
  });

  it("opening an unlocked entry raises no plan toast", async () => {
    useTierStore.setState({ isEntryLocked: () => false, canCreateEntry: () => true, maxConnections: -1 } as never);
    await useEntryStore.getState().openEntry("a1");
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("creating past the entry limit says so with a See plans action and creates nothing", async () => {
    useTierStore.setState({ isEntryLocked: () => false, canCreateEntry: () => false, maxConnections: 1 } as never);
    const made = await useEntryStore.getState().createEntry({ name: "x", entry_type: "ssh" } as never);
    expect(made).toBeNull();
    const [title, options] = toast.error.mock.calls[0] as [string, { actions: { label: string }[] }];
    expect(title).toBe("Entry limit reached on your plan.");
    expect(options.actions.map((a) => a.label)).toEqual(["See plans"]);
    expect(invoke).not.toHaveBeenCalledWith("entry_create", expect.anything(), expect.anything());
  });
});
