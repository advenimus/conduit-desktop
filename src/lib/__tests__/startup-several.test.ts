import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const toasts: { type: string; title: string }[] = [];
vi.mock("../../components/common/Toast", () => {
  const add = (type: string) => (title: string) => {
    toasts.push({ type, title });
    return "id";
  };
  return { toast: { success: add("success"), info: add("info"), warning: add("warning"), error: add("error"), dismiss: vi.fn(), update: vi.fn() } };
});

const { runStartupVault, goToVaultHubFromStartup, startupPromptClosed } = await import("../startup-vault");
const { useVaultStore } = await import("../../stores/vaultStore");
const { useStartupVaultStore } = await import("../../stores/startupVaultStore");
const { useAuthStore } = await import("../../stores/authStore");

const WORK = "/v/Work.conduit";
const HOME = "/v/Home.conduit";
const NOTES = "/v/Notes.conduit";
const auto = (path: string, name: string, vaultId: string) => ({ kind: "personal", path, name, auto: true, vaultId });
const prompt = (path: string, name: string, vaultId: string) => ({ kind: "personal", path, name, auto: false, vaultId });

let replies: Record<string, (args?: unknown) => unknown>;
let open: { id: string; kind: string; path: string | null }[];
const log: string[] = [];
const unlockRequests: (string | null)[] = [];

const invoke = vi.fn(async (channel: string, args?: unknown) => {
  const a = (args ?? {}) as Record<string, unknown>;
  log.push(channel === "vault_auto_unlock" ? `auto:${String(a.vaultId)}` : channel === "vault_open" ? `open:${String(a.filePath)}` : channel);
  const r = replies[channel];
  return r ? r(args) : undefined;
});

function onUnlockRequest() {
  unlockRequests.push(useVaultStore.getState().currentVaultPath);
}

const tick = () => new Promise((r) => setTimeout(r, 5));

beforeEach(() => {
  toasts.length = 0;
  log.length = 0;
  unlockRequests.length = 0;
  open = [];
  replies = {
    vault_exists: () => true,
    vault_is_unlocked: () => false,
    vault_get_path: () => WORK,
    settings_get: () => ({ recent_vaults: [WORK, HOME, NOTES], onboarding_completed: true }),
    get_pending_vault_file: () => null,
    open_vaults_list: () => ({ vaults: open, activeId: open[open.length - 1]?.id ?? null }),
    vault_open: (args) => ({ filePath: (args as { filePath: string }).filePath, exists: true }),
    vault_auto_unlock: (args) => {
      const id = (args as { vaultId: string }).vaultId;
      open.push({ id, kind: "personal", path: id === "L1" ? WORK : HOME });
      return { ok: true };
    },
    credential_list: () => [],
  };
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  document.addEventListener("conduit:unlock-vault", onUnlockRequest);
  useVaultStore.setState({ showVaultHub: true, isUnlocked: false, vaultType: "personal", autoConnectError: null, openVaults: [] });
  useStartupVaultStore.setState({ pending: true, opening: null, fallback: null });
  useAuthStore.setState({ isTeamMember: false, authMode: "local" });
});

afterEach(() => {
  document.removeEventListener("conduit:unlock-vault", onUnlockRequest);
});

describe("several vaults set to open at start", () => {
  it("each vault with a saved unlock opens by itself, one after the other, each with its own id", async () => {
    replies.vault_startup_plan = () => ({ kind: "several", steps: [auto(WORK, "Work", "L1"), auto(HOME, "Home", "L2")], missing: [] });
    await runStartupVault();
    expect(log.filter((l) => l.startsWith("auto:"))).toEqual(["auto:L1", "auto:L2"]);
    expect(toasts.map((t) => t.title)).toEqual(["Work unlocked automatically", "Home unlocked automatically"]);
    expect(log).toContain("vault_startup_done");
    expect(useVaultStore.getState().showVaultHub).toBe(false);
    expect(unlockRequests).toEqual([]);
  });

  it("a vault without automatic unlock asks for its own password, after the silent opens, one prompt at a time", async () => {
    replies.vault_startup_plan = () => ({ kind: "several", steps: [auto(WORK, "Work", "L1"), prompt(HOME, "Home", "L2"), prompt(NOTES, "Notes", "L3")], missing: [] });
    const run = runStartupVault();
    await tick();
    expect(log.filter((l) => l.startsWith("auto:") || l.startsWith("open:"))).toEqual(["auto:L1", `open:${HOME}`]);
    expect(unlockRequests).toEqual([HOME]);
    expect(useStartupVaultStore.getState().pending).toBe(false);
    startupPromptClosed();
    await tick();
    expect(unlockRequests).toEqual([HOME, NOTES]);
    expect(log).not.toContain("vault_startup_done");
    startupPromptClosed();
    await run;
    expect(log).toContain("vault_startup_done");
    expect(log.filter((l) => l.startsWith("auto:"))).toEqual(["auto:L1"]);
  });

  it("an automatic open that falls back asks for that vault after the others, naming it to main", async () => {
    replies.vault_startup_plan = () => ({ kind: "several", steps: [auto(WORK, "Work", "L1"), auto(HOME, "Home", "L2")], missing: [] });
    const ok = replies.vault_auto_unlock;
    replies.vault_auto_unlock = (args) => ((args as { vaultId: string }).vaultId === "L1" ? { ok: false, fallback: "stale" } : ok(args));
    const run = runStartupVault();
    await tick();
    expect(log.filter((l) => l.startsWith("auto:") || l.startsWith("open:"))).toEqual(["auto:L1", "auto:L2", `open:${WORK}`]);
    expect(useStartupVaultStore.getState().fallback).toEqual({ kind: "stale", name: "Work", vaultId: "L1" });
    expect(unlockRequests).toEqual([WORK]);
    startupPromptClosed();
    await run;
  });

  it("a team vault that cannot open (offline, or team access removed) says so, and the other vaults still open", async () => {
    replies.vault_startup_plan = () => ({ kind: "several", steps: [auto(WORK, "Work", "L1"), { kind: "team", teamVaultId: "t1" }, prompt(HOME, "Home", "L2")], missing: [] });
    useAuthStore.setState({ isTeamMember: true, authMode: "cached" });
    const run = runStartupVault();
    await tick();
    expect(useVaultStore.getState().autoConnectError).toMatch(/offline/);
    expect(unlockRequests).toEqual([HOME]);
    startupPromptClosed();
    await run;
    expect(log.filter((l) => l.startsWith("auto:"))).toEqual(["auto:L1"]);
    expect(useVaultStore.getState().showVaultHub).toBe(false);
  });

  it("a missing vault is named; the others still open", async () => {
    replies.vault_startup_plan = () => ({ kind: "several", steps: [auto(HOME, "Home", "L2")], missing: [{ fileName: "Work.conduit", path: WORK }] });
    await runStartupVault();
    expect(toasts.map((t) => [t.type, t.title])).toEqual([
      ["info", "Home unlocked automatically"],
      ["warning", "Couldn't find Work.conduit"],
    ]);
  });

  it("Go to Vault Hub stops every open still to come", async () => {
    let finish: (v: unknown) => void = () => undefined;
    replies.vault_startup_plan = () => ({ kind: "several", steps: [auto(WORK, "Work", "L1"), auto(HOME, "Home", "L2"), prompt(NOTES, "Notes", "L3")], missing: [] });
    replies.vault_auto_unlock = () => new Promise((r) => (finish = r));
    const run = runStartupVault();
    await tick();
    goToVaultHubFromStartup();
    finish({ ok: false, fallback: "not-allowed" });
    await run;
    expect(log).toContain("vault_startup_cancel");
    expect(log.filter((l) => l.startsWith("auto:") || l.startsWith("open:"))).toEqual(["auto:L1"]);
    expect(unlockRequests).toEqual([]);
    expect(useVaultStore.getState().showVaultHub).toBe(true);
  });
});
