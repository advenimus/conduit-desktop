import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import { createElement } from "react";

const toasts: { type: string; title: string; message?: unknown }[] = [];
vi.mock("../../components/common/Toast", () => {
  const add = (type: string) => (title: string, message?: unknown) => {
    toasts.push({ type, title, message });
    return "id";
  };
  return { toast: { success: add("success"), info: add("info"), warning: add("warning"), error: add("error"), dismiss: vi.fn(), update: vi.fn() } };
});

const { runStartupVault, skipStartupVault, retryStartupTeamVault, toastStartupOpenCancelled } = await import("../startup-vault");
const { useVaultStore } = await import("../../stores/vaultStore");
const { useStartupVaultStore } = await import("../../stores/startupVaultStore");
const { useSyncStore } = await import("../../stores/syncStore");
const { useAuthStore } = await import("../../stores/authStore");
const { useTeamStore } = await import("../../stores/teamStore");
const { useStartUnlockStore } = await import("../../stores/startUnlockStore");
const { default: FullScreenSpinner } = await import("../../components/common/FullScreenSpinner");

const WORK = "/v/Work.conduit";
let replies: Record<string, (args?: unknown) => unknown>;
const calls: string[] = [];
const invoke = vi.fn(async (channel: string, args?: unknown) => {
  calls.push(channel);
  const r = replies[channel];
  return r ? r(args) : undefined;
});
const unlockRequests: string[] = [];

beforeEach(() => {
  toasts.length = 0;
  calls.length = 0;
  unlockRequests.length = 0;
  replies = {
    vault_exists: () => true,
    vault_is_unlocked: () => false,
    vault_get_path: () => WORK,
    settings_get: () => ({ recent_vaults: [WORK], onboarding_completed: true }),
    get_pending_vault_file: () => null,
    vault_open: () => ({ filePath: WORK, exists: true }),
    credential_list: () => [],
  };
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
  document.addEventListener("conduit:unlock-vault", onUnlockRequest);
  useVaultStore.setState({ isUnlocked: false, vaultType: "personal", autoConnectError: null });
  useStartupVaultStore.setState({ pending: true, opening: null, fallback: null });
  useSyncStore.setState({ openError: null });
  useAuthStore.setState({ isTeamMember: false, authMode: "local" });
});

function onUnlockRequest() {
  unlockRequests.push("unlock");
}

afterEach(() => {
  document.removeEventListener("conduit:unlock-vault", onUnlockRequest);
  cleanup();
});

// Before the runStartupVault cases: the last of them leaves a start running that never finishes.
describe("the start unlock prompt after the startup vaults", () => {
  const TRUSTED_WORK = { vaultId: "lin-work", name: "Work", path: WORK, touchId: true, open: false };
  const HOME = { vaultId: "lin-home", name: "Home", path: "/v/Home.conduit", touchId: false, open: false };

  beforeEach(() => {
    useStartUnlockStore.setState({ vaults: null, errors: {}, busy: false });
  });

  it("lists the trusted vaults still locked once the startup vaults are done", async () => {
    replies.vault_startup_plan = () => ({ kind: "hub" });
    replies.start_unlock_begin = () => [TRUSTED_WORK, HOME];
    replies.start_unlock_vaults = () => [TRUSTED_WORK, HOME];
    await runStartupVault();
    expect(useStartUnlockStore.getState().vaults).toEqual([TRUSTED_WORK, HOME]);
  });

  it("a trusted startup vault is asked for in the prompt, not in its own unlock dialog", async () => {
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: false });
    replies.start_unlock_begin = () => [TRUSTED_WORK];
    replies.start_unlock_vaults = () => [TRUSTED_WORK];
    await runStartupVault();
    expect(unlockRequests).toEqual([]);
    expect(useStartUnlockStore.getState().vaults).toEqual([TRUSTED_WORK]);
  });

  it("with several startup vaults, the trusted one is left to the prompt too", async () => {
    replies.vault_startup_plan = () => ({ kind: "several", steps: [{ kind: "personal", path: WORK, name: "Work", auto: false, vaultId: "lin-work" }], missing: [] });
    replies.start_unlock_begin = () => [TRUSTED_WORK];
    replies.start_unlock_vaults = () => [TRUSTED_WORK];
    await runStartupVault();
    expect(unlockRequests).toEqual([]);
    expect(useStartUnlockStore.getState().vaults).toEqual([TRUSTED_WORK]);
  });

  it("a trusted vault that opened at start by its saved unlock is not asked for; with none locked there is no prompt", async () => {
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: true });
    replies.vault_auto_unlock = () => ({ ok: true });
    replies.start_unlock_begin = () => [TRUSTED_WORK];
    replies.start_unlock_vaults = () => [{ ...TRUSTED_WORK, open: true }];
    await runStartupVault();
    expect(useStartUnlockStore.getState().vaults).toBeNull();
    expect(calls).toContain("start_unlock_end");
  });

  it("tells the user when the trusted vaults cannot be listed, so a vault that would have opened is never left locked in silence", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => undefined);
    replies.vault_startup_plan = () => ({ kind: "hub" });
    replies.start_unlock_begin = () => {
      throw new Error("main went away");
    };
    await runStartupVault();
    expect(useStartUnlockStore.getState().vaults).toBeNull();
    expect(toasts).toContainEqual({ type: "warning", title: "Couldn't offer to unlock your trusted vaults", message: "Unlock them from the Vaults pane." });
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });

  it("nothing trusted: no prompt", async () => {
    replies.vault_startup_plan = () => ({ kind: "hub" });
    replies.start_unlock_begin = () => null;
    await runStartupVault();
    expect(useStartUnlockStore.getState().vaults).toBeNull();
    expect(calls).not.toContain("start_unlock_vaults");
  });
});

describe("runStartupVault (docs/AUTO_UNLOCK.md 4.2)", () => {
  it("hub plan: nothing opens; a skip or a missing file says so", async () => {
    replies.vault_startup_plan = () => ({ kind: "hub", skipped: { name: "Work" } });
    await runStartupVault();
    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(useStartupVaultStore.getState().pending).toBe(false);
    expect(toasts).toEqual([{ type: "info", title: "Startup vault skipped", message: "Conduit started with no vault open. Work opens next time." }]);
    toasts.length = 0;
    replies.vault_startup_plan = () => ({ kind: "hub", missing: { fileName: "Work.conduit", path: WORK } });
    await runStartupVault();
    expect(toasts[0]).toMatchObject({ type: "warning", title: "Couldn't find Work.conduit" });
  });

  it("personal without a saved unlock: opens it and asks for the password", async () => {
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: false });
    await runStartupVault();
    expect(calls).toContain("vault_open");
    expect(unlockRequests).toEqual(["unlock"]);
    expect(calls).not.toContain("vault_auto_unlock");
  });

  it("automatic unlock: the vault opens with a toast that offers Turn off", async () => {
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: true });
    replies.vault_auto_unlock = () => {
      replies.vault_is_unlocked = () => true;
      return { ok: true };
    };
    await runStartupVault();
    expect(toasts[0]).toMatchObject({ type: "info", title: "Work unlocked automatically" });
    expect(useStartupVaultStore.getState().opening).toBeNull();
  });

  it("stale: the unlock prompt with the stale note", async () => {
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: true });
    replies.vault_auto_unlock = () => ({ ok: false, fallback: "stale" });
    await runStartupVault();
    expect(useStartupVaultStore.getState().fallback).toEqual({ kind: "stale", name: "Work" });
    expect(unlockRequests).toEqual(["unlock"]);
  });

  it("a gate error from main opens its dialog in the saved form", async () => {
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: true });
    replies.vault_auto_unlock = () => {
      throw new Error(JSON.stringify({ code: "VAULT_SIGN_IN_REQUIRED", fileName: "Work.conduit" }));
    };
    await runStartupVault();
    expect(useStartupVaultStore.getState().fallback).toEqual({ kind: "saved", name: "Work" });
  });

  it("Skip cancels the open, starts with no vault open and says so", async () => {
    let finish: (v: unknown) => void = () => undefined;
    replies.vault_startup_plan = () => ({ kind: "personal", path: WORK, name: "Work", auto: true });
    replies.vault_auto_unlock = () => new Promise((r) => (finish = r));
    const run = runStartupVault();
    await new Promise((r) => setTimeout(r, 5));
    expect(useStartupVaultStore.getState().opening).toEqual({ text: "Opening Work...", cancellable: true });
    skipStartupVault();
    expect(calls).toContain("vault_startup_cancel");
    finish({ ok: false, fallback: "not-allowed" });
    await run;
    expect(useVaultStore.getState().isUnlocked).toBe(false);
    expect(unlockRequests).toEqual([]);
    expect(toasts[0]).toMatchObject({ title: "Startup vault skipped", message: "Conduit started with no vault open. Work opens next time." });
  });

  it("says so when the last team vault could not be reconnected because the team key check failed", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    useAuthStore.setState({ isTeamMember: true, authMode: "authenticated" });
    replies.identity_key_exists = () => {
      throw new Error("main is busy");
    };
    replies.settings_get = () => ({ onboarding_completed: true, last_vault_type: "team", last_team_vault_id: "t1" });
    replies.vault_startup_plan = () => ({ kind: "automatic" });
    await runStartupVault();
    expect(calls).not.toContain("team_vault_open");
    expect(useVaultStore.getState().autoConnectError).toBe("Conduit couldn't reconnect to your team vault.");
  });

  describe("for someone on no team", () => {
    const LAST_TEAM = { onboarding_completed: true, last_vault_type: "team", last_team_vault_id: "t1" };
    beforeEach(() => {
      vi.spyOn(console, "error").mockImplementation(() => undefined);
      useAuthStore.setState({ isTeamMember: false, authMode: "authenticated" });
      useTeamStore.setState({ teamVaults: [] });
      replies.identity_key_exists = () => true;
      replies.settings_get = () => LAST_TEAM;
      replies.team_vault_list = () => [{ id: "t1", name: "Kept" }];
    });

    it.each([{ kind: "team", teamVaultId: "t1" }, { kind: "automatic" }])("opens a team vault they are still in ($kind)", async (plan) => {
      replies.vault_startup_plan = () => plan;
      await runStartupVault();
      expect(calls).toContain("team_vault_open");
      expect(useVaultStore.getState().autoConnectError).toBeNull();
    });

    it("does not try the last team vault they used once they are no longer in it", async () => {
      replies.vault_startup_plan = () => ({ kind: "automatic" });
      replies.team_vault_list = () => [];
      await runStartupVault();
      expect(calls).not.toContain("team_vault_open");
      expect(useVaultStore.getState().autoConnectError).toBeNull();
    });

    it("says so when the vaults they are in cannot be read", async () => {
      replies.vault_startup_plan = () => ({ kind: "automatic" });
      replies.team_vault_list = () => Promise.reject(new Error("offline"));
      await runStartupVault();
      expect(calls).not.toContain("team_vault_open");
      expect(useVaultStore.getState().autoConnectError).toBe("Conduit couldn't reconnect to your team vault.");
    });

    it("opens no team vault signed out, or without a key on this device", async () => {
      for (const without of ["session", "key"] as const) {
        calls.length = 0;
        useStartupVaultStore.setState({ pending: true });
        useAuthStore.setState({ authMode: without === "session" ? "local" : "authenticated" });
        replies.identity_key_exists = () => without !== "key";
        replies.vault_startup_plan = () => ({ kind: "team", teamVaultId: "t1" });
        await runStartupVault();
        expect([without, calls.includes("team_vault_open")]).toEqual([without, false]);
        expect(useVaultStore.getState().autoConnectError).toBe("Conduit couldn't open the team vault chosen for startup.");
      }
    });
  });

  it("says so when the vault file Conduit was opened with could not be read", async () => {
    vi.spyOn(console, "warn").mockImplementation(() => undefined);
    replies.get_pending_vault_file = () => {
      throw new Error("main is busy");
    };
    replies.vault_startup_plan = () => ({ kind: "hub" });
    await runStartupVault();
    expect(toasts).toContainEqual(expect.objectContaining({ type: "warning", title: "Couldn't open the vault file you opened Conduit with" }));
  });

  it("a chosen team vault shows the opening screen with Skip; the last team rule does not", async () => {
    useAuthStore.setState({ isTeamMember: true, authMode: "authenticated" });
    replies.identity_key_exists = () => true;
    let opened: (v: unknown) => void = () => undefined;
    replies.team_vault_open = () => new Promise((r) => (opened = r));
    replies.vault_startup_plan = () => ({ kind: "team", teamVaultId: "t1" });
    const run = runStartupVault();
    await new Promise((r) => setTimeout(r, 5));
    expect(useStartupVaultStore.getState().opening).toEqual({ text: "Connecting to team vault...", cancellable: true });
    opened(undefined);
    await run;
    useVaultStore.setState({ vaultType: "personal", isUnlocked: false });
    replies.settings_get = () => ({ onboarding_completed: true, last_vault_type: "team", last_team_vault_id: "t1" });
    replies.vault_startup_plan = () => ({ kind: "automatic" });
    replies.team_vault_open = () => new Promise(() => undefined);
    void runStartupVault();
    await new Promise((r) => setTimeout(r, 5));
    expect(useVaultStore.getState().autoConnectInProgress).toBe(true);
    expect(useStartupVaultStore.getState().opening).toBeNull();
  });

  it("does not plan while onboarding has not finished", async () => {
    replies.settings_get = () => ({ onboarding_completed: false });
    await runStartupVault();
    expect(calls).not.toContain("vault_startup_plan");
  });
});

describe("the opening screen (spec 2.3)", () => {
  it("announces its text and focuses Skip, which Escape also presses", () => {
    const onSkip = vi.fn();
    render(createElement(FullScreenSpinner, { text: "Opening Work...", onSkip }));
    expect(screen.getByRole("status")).toHaveTextContent("Opening Work...");
    const button = screen.getByRole("button", { name: "Skip" });
    expect(button).toHaveFocus();
    fireEvent.keyDown(button, { key: "Escape" });
    expect(onSkip).toHaveBeenCalledTimes(1);
  });
});

describe("Cancel on a fallback of an automatic attempt", () => {
  it("says it tries again only when the saved unlock was kept", () => {
    toastStartupOpenCancelled("Work", "saved");
    toastStartupOpenCancelled("Work", "unreadable");
    toastStartupOpenCancelled("Work", "stale");
    expect(toasts.map((t) => [t.title, (t.message as { message: string }).message])).toEqual([
      ["Work didn't open", "It will try again at the next start."],
      ["Work didn't open", "It will try again at the next start."],
      ["Work didn't open", "Automatic unlock is off. Conduit will ask for the master password at the next start."],
    ]);
    expect(calls.filter((c) => c === "vault_startup_done")).toHaveLength(3);
  });
});

describe("Retry after the startup team vault did not connect", () => {
  const openTeamVault = vi.fn(async () => undefined);
  const original = useVaultStore.getState().openTeamVault;

  beforeEach(() => {
    openTeamVault.mockClear();
    useVaultStore.setState({ openTeamVault, autoConnectError: "Could not reach the server" });
    useStartupVaultStore.setState({ status: null });
  });

  afterEach(() => {
    useVaultStore.setState({ openTeamVault: original, autoConnectError: null, autoConnectInProgress: false });
  });

  it("clears the error and connects the team vault set to open at start", async () => {
    useStartupVaultStore.setState({
      status: { platform: "darwin", store: { usable: true, reason: "ok", storeName: "Keychain" }, startupVaults: [{ kind: "personal", path: WORK, lineageId: null }, { kind: "team", teamVaultId: "t1" }], savedPaths: [], onVaultIds: [] },
    });
    await retryStartupTeamVault();
    expect(openTeamVault).toHaveBeenCalledWith("t1");
    expect(useVaultStore.getState().autoConnectError).toBeNull();
    expect(useVaultStore.getState().autoConnectInProgress).toBe(false);
  });

  it("falls back to the last team vault used", async () => {
    replies.settings_get = () => ({ last_vault_type: "team", last_team_vault_id: "t9" });
    await retryStartupTeamVault();
    expect(openTeamVault).toHaveBeenCalledWith("t9");
  });

  it("with no team vault to connect, only clears the error", async () => {
    await retryStartupTeamVault();
    expect(openTeamVault).not.toHaveBeenCalled();
    expect(useVaultStore.getState().autoConnectError).toBeNull();
  });

  it("shows the new reason when the connect fails again", async () => {
    replies.settings_get = () => ({ last_vault_type: "team", last_team_vault_id: "t9" });
    openTeamVault.mockRejectedValueOnce(new Error("Still offline"));
    await retryStartupTeamVault();
    expect(useVaultStore.getState().autoConnectError).toBe("Still offline");
    expect(useVaultStore.getState().autoConnectInProgress).toBe(false);
  });
});
