import { beforeEach, describe, expect, it, vi } from "vitest";
import type { EntryMeta } from "../../types/entry";
import { HARDCODED_RDP_DEFAULTS } from "../../types/entry";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
vi.mock("../../components/common/Toast", () => ({ toast: { error: vi.fn(), info: vi.fn(), success: vi.fn(), warning: vi.fn() } }));
vi.mock("../../components/sessions/TerminalView", () => ({ disposeTerminalEntry: vi.fn() }));

const { useEntryStore } = await import("../entryStore");
const { useSessionStore, vaultOfTab } = await import("../sessionStore");
const { useSettingsStore } = await import("../settingsStore");
const { useTierStore } = await import("../tierStore");
const { useVaultStore } = await import("../vaultStore");

const OPENS: Record<string, string> = { ssh: "ssh_session_create", rdp: "rdp_connect", vnc: "vnc_connect", web: "web_session_create" };

function entry(type: string): EntryMeta {
  return { id: `e-${type}`, name: type, entry_type: type, host: "10.0.0.5", port: null, config: {} } as unknown as EntryMeta;
}

function sent(channel: string): Record<string, unknown> {
  const call = invoke.mock.calls.find((c) => c[0] === channel);
  if (!call) throw new Error(`${channel} was not called`);
  return call[1] as Record<string, unknown>;
}

function show(id: string, kind: "personal" | "team") {
  useVaultStore.setState({ openVaults: [{ id, kind, name: null, teamId: null, unlocked: true, lockedReason: null }], activeVaultId: id });
}

let reported: unknown = { vaults: [], activeId: null };

beforeEach(() => {
  invoke.mockReset();
  reported = { vaults: [], activeId: null };
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "entry_resolve_credential") return { source: "inline", username: "u", password: "pw", domain: null };
    if (cmd === "rdp_connect") return { sessionId: "e-rdp", width: 1920, height: 1080, mode: "gfx" };
    if (cmd === "ssh_session_create" || cmd === "web_session_create") return "real-id";
    if (cmd === "open_vaults_list") return reported;
    return null;
  });
  useSessionStore.setState({ sessions: [], activeSessionId: null });
  useSettingsStore.setState({ sessionDefaultsRdp: { ...HARDCODED_RDP_DEFAULTS } });
  useTierStore.setState({ isEntryLocked: () => false } as never);
  useEntryStore.setState({ entries: Object.keys(OPENS).map(entry) } as never);
  show("lin-A", "personal");
});

describe("opening an entry names the vault it is in", () => {
  it.each(Object.entries(OPENS))("%s sends the vault and the entry", async (type, channel) => {
    await useEntryStore.getState().openEntry(`e-${type}`);
    await vi.waitFor(() => sent(channel));

    expect(sent(channel)).toMatchObject({ vaultId: "lin-A", entryId: `e-${type}` });
  });

  it("a command tab keeps the vault its entry is in, for each run", async () => {
    useEntryStore.setState({ entries: [entry("command")] } as never);
    await useEntryStore.getState().openEntry("e-command");

    expect(vaultOfTab("e-command")).toBe("lin-A");
    show("tv-clinic", "team");
    expect(vaultOfTab("e-command")).toBe("lin-A");
  });

  it("an entry of a team vault names that team vault", async () => {
    show("tv-clinic", "team");
    await useEntryStore.getState().openEntry("e-ssh");

    expect(sent("ssh_session_create")).toMatchObject({ vaultId: "tv-clinic", entryId: "e-ssh" });
  });

  it("opening with another stored login names the vault too", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "credential_get") return { username: "other", password: "pw", domain: null, private_key: null };
      if (cmd === "ssh_session_create") return "real-id";
      return null;
    });
    await useEntryStore.getState().openEntryWithCredential("e-ssh", "cred-1");

    expect(sent("ssh_session_create")).toMatchObject({ vaultId: "lin-A", entryId: "e-ssh" });
  });

  it.each(["ssh", "rdp"])("a %s entry opens with only its ids: the main process reads its address and login from the vault", async (type) => {
    await useEntryStore.getState().openEntry(`e-${type}`);
    await vi.waitFor(() => sent(OPENS[type]));

    const calls = invoke.mock.calls.map((c) => c[0]);
    expect(calls).not.toContain("entry_resolve_credential");
    const args = sent(OPENS[type]);
    expect(args).toMatchObject({ vaultId: "lin-A", entryId: `e-${type}` });
    for (const key of ["host", "port", "username", "password", "privateKey", "domain", "credentialId"]) expect(args).not.toHaveProperty(key);
  });

  it.each(["ssh", "rdp"])("a %s entry opened with another stored login names that login, not its password", async (type) => {
    await useEntryStore.getState().openEntryWithCredential(`e-${type}`, "cred-1");
    await vi.waitFor(() => sent(OPENS[type]));

    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("credential_get");
    const args = sent(OPENS[type]);
    expect(args).toMatchObject({ vaultId: "lin-A", entryId: `e-${type}`, credentialId: "cred-1" });
    for (const key of ["username", "password", "privateKey", "domain"]) expect(args).not.toHaveProperty(key);
  });

  it("a VNC entry opens with only its ids: the main process reads its login from the vault", async () => {
    await useEntryStore.getState().openEntry("e-vnc");
    await vi.waitFor(() => sent("vnc_connect"));

    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("entry_resolve_credential");
    expect(sent("vnc_connect")).toEqual({ sessionId: "e-vnc", host: "10.0.0.5", port: 5900, vaultId: "lin-A", entryId: "e-vnc" });
  });

  it("a VNC entry opened with another stored login names that login, not its password", async () => {
    await useEntryStore.getState().openEntryWithCredential("e-vnc", "cred-1");
    await vi.waitFor(() => sent("vnc_connect"));

    expect(invoke.mock.calls.map((c) => c[0])).not.toContain("credential_get");
    expect(sent("vnc_connect")).toEqual({ sessionId: "e-vnc", host: "10.0.0.5", port: 5900, vaultId: "lin-A", entryId: "e-vnc", credentialId: "cred-1" });
  });

  it("a reconnect names the vault again", async () => {
    await useEntryStore.getState().openEntry("e-vnc");
    invoke.mockClear();

    await useEntryStore.getState().reconnectSession("e-vnc");

    expect(sent("vnc_connect")).toMatchObject({ vaultId: "lin-A", entryId: "e-vnc" });
  });

  it("asks the main process for the vault's id when the window does not know it yet", async () => {
    useVaultStore.setState({ openVaults: [], activeVaultId: null });
    useVaultStore.setState({ isUnlocked: true, vaultType: "personal" } as never);
    reported = { vaults: [{ id: "lin-B", kind: "personal", name: null, teamId: null, lockReason: null, path: null }], activeId: "lin-B" };

    await useEntryStore.getState().openEntry("e-ssh");

    expect(sent("ssh_session_create")).toMatchObject({ vaultId: "lin-B", entryId: "e-ssh" });
  });

  it("names no vault when none is open, so the main process refuses", async () => {
    useVaultStore.setState({ openVaults: [], activeVaultId: null });

    await useEntryStore.getState().openEntry("e-ssh");

    expect(sent("ssh_session_create").vaultId).toBeNull();
  });
});
