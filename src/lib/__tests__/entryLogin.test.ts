import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.fn();
vi.mock("../electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const toast = { error: vi.fn(), info: vi.fn(), success: vi.fn() };
vi.mock("../../components/common/Toast", () => ({ toast }));

const { copyEntryPassword, typeEntryLogin } = await import("../entryLogin");
const { useSessionStore } = await import("../../stores/sessionStore");

let login: Record<string, unknown> | null = null;

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockReset();
  Object.values(toast).forEach((f) => f.mockReset());
  login = { username: "ana", password: null, has_password: true };
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "entry_resolve_credential") return login;
    if (cmd === "entry_copy_password") return true;
    return undefined;
  });
  useSessionStore.setState({ sessions: [], activeSessionId: null });
});

const calls = () => invoke.mock.calls.map((c) => [c[0], c[1]]);

describe("copying an entry's password", () => {
  it("asks the main process to copy it, naming the vault", async () => {
    await copyEntryPassword("e1", "lin-A");

    expect(calls()).toEqual([["entry_copy_password", { id: "e1", vaultId: "lin-A" }]]);
    expect(toast.success).toHaveBeenCalledWith("Password copied");
  });

  it("says when there is no password", async () => {
    invoke.mockResolvedValue(false);
    await copyEntryPassword("e1", "lin-A");

    expect(toast.error).toHaveBeenCalledWith("No password available");
  });

  it("says when the copy fails", async () => {
    invoke.mockRejectedValue(new Error("This entry is locked. Upgrade your plan to access it."));
    await copyEntryPassword("e1", "lin-A");

    expect(toast.error).toHaveBeenCalledWith("This entry is locked. Upgrade your plan to access it.");
  });
});

describe("typing an entry's login", () => {
  it("has the main process type it into the active session after a pause, naming the session", async () => {
    useSessionStore.setState({ sessions: [{ id: "s1", type: "ssh", title: "x", status: "connected" }] as never, activeSessionId: "s1" });

    const done = typeEntryLogin("e1", "username_tab_password", "lin-A");
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(calls()).toEqual([
      ["entry_resolve_credential", { id: "e1", vaultId: "lin-A" }],
      ["entry_type_login", { id: "e1", fields: "username_tab_password", sessionId: "s1", sessionType: "ssh", vaultId: "lin-A" }],
    ]);
    expect(toast.success).toHaveBeenCalledWith("Credentials typed");
  });

  it("has the main process type into the focused app when no session is active", async () => {
    const done = typeEntryLogin("e1", "password", "lin-A");
    await vi.advanceTimersByTimeAsync(3000);
    await done;

    expect(calls()[calls().length - 1]).toEqual(["entry_type_login", { id: "e1", fields: "password", vaultId: "lin-A" }]);
    expect(toast.success).toHaveBeenCalledWith("Password typed");
  });

  it("types nothing when the login has no such part", async () => {
    login = { username: null, password: null, has_password: false };

    await typeEntryLogin("e1", "password", "lin-A");
    await typeEntryLogin("e1", "username", "lin-A");

    expect(calls().map((c) => c[0])).not.toContain("entry_type_login");
    expect(toast.error.mock.calls).toEqual([["No password available"], ["No username available"]]);
  });

  it("stops when the session closes during the pause", async () => {
    useSessionStore.setState({ sessions: [{ id: "s1", type: "rdp", title: "x", status: "connected" }] as never, activeSessionId: "s1" });

    const done = typeEntryLogin("e1", "username", "lin-A");
    await vi.advanceTimersByTimeAsync(0);
    expect(toast.info).toHaveBeenCalled();
    useSessionStore.setState({ sessions: [], activeSessionId: null });
    await vi.advanceTimersByTimeAsync(2000);
    await done;

    expect(calls().map((c) => c[0])).not.toContain("entry_type_login");
    expect(toast.error).toHaveBeenCalledWith("Session closed during auto-type delay");
  });
});
