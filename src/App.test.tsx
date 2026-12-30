import { describe, it, expect, vi, beforeAll, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, waitFor, within, act } from "@testing-library/react";

import type { OverlayState, SerializedToast } from "./types/toast";

type AuthMode = "authenticated" | "local" | "cached" | null;

const invoke = vi.fn<(channel: string, args?: unknown) => Promise<unknown>>();

// An open vault: the startup check finds it unlocked.
const OPEN_VAULT: Readonly<Record<string, unknown>> = {
  vault_exists: true,
  vault_is_unlocked: true,
  vault_get_path: "/tmp/Acme.conduit",
  settings_get: { onboarding_completed: true },
  entry_list: [],
  folder_list: [],
  credential_list: [],
  team_check_invitations: [],
};

function stubElectron(authMode: AuthMode, { pending, replies = {} }: { pending?: Promise<unknown>; replies?: Readonly<Record<string, unknown>> } = {}): void {
  invoke.mockImplementation((channel) => {
    if (channel === "auth_initialize") {
      return pending ?? Promise.resolve(replies.auth_initialize ?? { user: null, profile: null, isAuthenticated: false, emailConfirmed: false, authMode });
    }
    return Promise.resolve(replies[channel] ?? null);
  });
  vi.stubGlobal("electron", { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() });
}

type Modules = {
  App: typeof import("./App").default;
  useAuthStore: typeof import("./stores/authStore").useAuthStore;
  useVaultStore: typeof import("./stores/vaultStore").useVaultStore;
  useTeamStore: typeof import("./stores/teamStore").useTeamStore;
  useShellStore: typeof import("./stores/shellStore").useShellStore;
  useSyncStore: typeof import("./stores/syncStore").useSyncStore;
  useStartupVaultStore: typeof import("./stores/startupVaultStore").useStartupVaultStore;
};
let modules: Modules;

// Loaded once, after a stub: some stores call window.electron while their module loads. Loading App's
// whole module graph takes seconds on a busy machine, so it happens here and not inside a test.
beforeAll(async () => {
  stubElectron(null);
  const [app, auth, vault, team, shell, sync, startup] = await Promise.all([import("./App"), import("./stores/authStore"), import("./stores/vaultStore"), import("./stores/teamStore"), import("./stores/shellStore"), import("./stores/syncStore"), import("./stores/startupVaultStore")]);
  modules = { App: app.default, useAuthStore: auth.useAuthStore, useVaultStore: vault.useVaultStore, useTeamStore: team.useTeamStore, useShellStore: shell.useShellStore, useSyncStore: sync.useSyncStore, useStartupVaultStore: startup.useStartupVaultStore };
  vi.unstubAllGlobals();
}, 60_000);

// The stores are module singletons, so each render starts from the state a fresh launch has.
function renderApp(): void {
  const { App, useAuthStore, useVaultStore, useSyncStore, useStartupVaultStore } = modules;
  useSyncStore.setState({ state: null });
  useStartupVaultStore.setState({ pending: true, opening: null });
  useAuthStore.setState({ isInitializing: true, isAuthenticated: false, authMode: null, user: null, profile: null, error: null });
  useVaultStore.setState({ autoConnectInProgress: false, autoConnectError: null, isUnlocked: false, openVaults: [], activeVaultId: null });
  render(<App />);
}

// The main layout is up once its app shell is in the page.
async function mainLayoutShown(): Promise<void> {
  await waitFor(() => expect(document.querySelector("[data-cv-app-shell]")).not.toBeNull());
}

afterEach(() => {
  cleanup();
  invoke.mockReset();
  vi.unstubAllGlobals();
});

describe("App startup", () => {
  it("shows the loading screen, whose whole text is Loading..., while auth initializes", async () => {
    stubElectron(null, { pending: new Promise(() => {}) });
    renderApp();
    expect(document.body.textContent).toBe("Loading...");
  });

  it("then shows the sign-in screen when the stubbed auth has no session", async () => {
    stubElectron(null);
    renderApp();
    expect(await screen.findByRole("heading", { name: "Conduit" })).toBeInTheDocument();
    expect(screen.getByText("Chat with your AI agent. You stay in charge.")).toBeInTheDocument();
    expect(screen.getByText("New accounts start with a 30-day free trial of Pro")).toBeInTheDocument();
  });

  it("offers Sign in, Create account and Continue without signing in", async () => {
    stubElectron(null);
    renderApp();
    expect(await screen.findByRole("button", { name: "Sign in" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Create account" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Continue without signing in" })).toBeInTheDocument();
  });
});

describe("App first run", () => {
  it("shows the tour in local mode when it was never completed", async () => {
    stubElectron("local", { replies: { ...OPEN_VAULT, settings_get: {} } });
    renderApp();
    expect(await screen.findByRole("heading", { level: 2, name: "What Conduit does" })).toBeInTheDocument();
  });
});

describe("App main layout and banners", () => {
  it("draws no accent line across the top: the tab strip's hairline is the window's edge", async () => {
    stubElectron("local", { replies: OPEN_VAULT });
    renderApp();
    await mainLayoutShown();
    expect(document.querySelector("[data-cv-accent-line]")).toBeNull();
    expect(document.querySelector("[data-cv-app-shell]")?.firstElementChild?.hasAttribute("data-cv-top-banners")).toBe(true);
  });

  it("has no agent panel: no toggle, no divider and no panel beside the sessions", async () => {
    stubElectron("local", { replies: OPEN_VAULT });
    renderApp();
    await mainLayoutShown();
    expect(screen.queryByLabelText("Agent terminal")).toBeNull();
    expect(document.querySelector("[data-cv-ai-toggle]")).toBeNull();
    expect(document.querySelector("[data-cv-ai-divider]")).toBeNull();
    expect(document.querySelector("[data-cv-ai-panel]")).toBeNull();
  });

  it("shows the centered offline banner without role=status and with its Reconnect button in cached mode", async () => {
    stubElectron("cached", { replies: OPEN_VAULT });
    renderApp();
    await mainLayoutShown();
    const text = screen.getByText("Working offline. Using cached features.");
    const banner = text.closest("[data-cv-banner-text]")!.parentElement as HTMLElement;
    expect(banner.getAttribute("role")).toBeNull();
    expect(banner.className).toContain("justify-center");
    const reconnect = screen.getByRole("button", { name: "Reconnect" });
    expect(banner.contains(reconnect)).toBe(true);
    expect(document.querySelectorAll('[role="status"]')).toHaveLength(0);
    const top = [...document.querySelector("[data-cv-top-banners]")!.children];
    expect(top).toEqual([banner]);
    expect(banner).toHaveAttribute("data-cv-top-banner");
  });

  it("shows the same offline banner with no vault open in cached mode", async () => {
    stubElectron("cached", { replies: { vault_exists: false, settings_get: { onboarding_completed: true }, team_check_invitations: [] } });
    renderApp();
    const text = await screen.findByText("Working offline. Using cached features.");
    const banner = text.closest("[data-cv-banner-text]")!.parentElement as HTMLElement;
    expect(banner.getAttribute("role")).toBeNull();
    expect(screen.getByRole("button", { name: "Reconnect" })).toBeInTheDocument();
  });
});

describe("a new device that asks for the team key", () => {
  const signedIn = (isTeamMember: boolean) => ({
    user: { id: "u1", email: "me@example.com" }, profile: { is_team_member: isTeamMember }, isAuthenticated: true, emailConfirmed: true, authMode: "authenticated",
  });
  const called = (name: string) => invoke.mock.calls.some(([channel]) => channel === name);
  async function start(isTeamMember: boolean, teamVaults: object[], more: Record<string, unknown> = {}): Promise<void> {
    stubElectron("authenticated", {
      replies: {
        ...OPEN_VAULT, auth_initialize: signedIn(isTeamMember), team_vault_list: teamVaults,
        device_auth_list_pending: [{ id: "r1", requesting_device_name: "New laptop", remaining_ms: 600_000 }], ...more,
      },
    });
    renderApp();
    await mainLayoutShown();
    await waitFor(() => expect(called("team_vault_list")).toBe(true));
  }

  it("is shown to someone still in a team vault, on a team or not", async () => {
    await start(false, [{ id: "tv1", name: "Kept", team_id: "t1", member_count: 1 }]);
    expect(await screen.findByText(/New laptop/)).toBeInTheDocument();
  });

  it("stays closed once closed, and a new request still comes up", async () => {
    const requests = [{ id: "r1", requesting_device_name: "New laptop", remaining_ms: 600_000 }];
    await start(false, [{ id: "tv1", name: "Kept", team_id: "t1", member_count: 1 }], { device_auth_list_pending: requests });
    await screen.findByText(/New laptop/);
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((channel, args) => (channel === "device_auth_deny" ? Promise.reject(new Error("Failed to deny request: offline")) : answer(channel, args)));
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    await screen.findByText("Failed to deny request: offline");
    const polls = () => invoke.mock.calls.filter(([channel]) => channel === "device_auth_list_pending").length;
    const before = polls();
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
    await waitFor(() => expect(polls()).toBeGreaterThan(before));
    await act(() => new Promise<void>((r) => setTimeout(r, 20)));
    expect(screen.queryByText(/New laptop/)).toBeNull();
    requests.push({ id: "r2", requesting_device_name: "New phone", remaining_ms: 600_000 });
    act(() => modules.useAuthStore.setState({ isAuthenticated: false }));
    act(() => modules.useAuthStore.setState({ isAuthenticated: true }));
    expect(await screen.findByText(/New phone/)).toBeInTheDocument();
  });

  it("goes when another account takes over, whose own team vaults are then loaded", async () => {
    const replies: Record<string, unknown> = { device_auth_list_pending: [{ id: "r1", requesting_device_name: "New laptop", remaining_ms: 600_000 }] };
    await start(true, [{ id: "tv1", name: "Vault of A", team_id: "t1", member_count: 1 }], replies);
    await screen.findByText(/New laptop/);
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((channel, args) => {
      if (channel === "team_vault_list") return Promise.resolve([{ id: "tv2", name: "Vault of B", team_id: "t2", member_count: 1 }]);
      return channel === "device_auth_list_pending" ? Promise.resolve([]) : answer(channel, args);
    });
    act(() => modules.useAuthStore.getState().handleAuthStateChanged({ ...signedIn(true), user: { id: "u2", email: "b@example.com" } } as never));
    await waitFor(() => expect(modules.useTeamStore.getState().teamVaults.map((v) => v.name)).toEqual(["Vault of B"]));
    expect(screen.queryByText(/New laptop/)).toBeNull();
  });

  it("is not looked for without a team or a team vault", async () => {
    await start(false, []);
    await act(() => new Promise<void>((r) => setTimeout(r, 20)));
    expect(called("device_auth_list_pending")).toBe(false);
  });
});

describe("App with no vault open", () => {
  async function renderNoVault(authMode: AuthMode = "local"): Promise<void> {
    const signedIn = { user: { id: "u1", email: "me@example.com" }, profile: null, isAuthenticated: true, emailConfirmed: true, authMode };
    stubElectron(authMode, {
      replies: { vault_exists: false, settings_get: { onboarding_completed: true }, team_check_invitations: [], team_vault_list: [], ...(authMode === "authenticated" ? { auth_initialize: signedIn } : {}) },
    });
    renderApp();
    await mainLayoutShown();
  }

  it.each<AuthMode>(["local", "authenticated"])("keeps the normal shell in %s mode, and the Vaults pane says no vault is open", async (mode) => {
    await renderNoVault(mode);
    fireEvent.click(await screen.findByRole("radio", { name: "Vaults" }));
    const empty = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-cv-no-vault]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(document.querySelector("[data-cv-app-shell]")).not.toBeNull();
    expect(empty.textContent).toContain("Open or create a vault to get started");
    expect(screen.getByRole("button", { name: "New vault" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Open vault file" })).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("Vault Hub");
  });

  it("shows the startup connect error with Retry in the Vaults pane, not in a separate screen", async () => {
    await renderNoVault();
    fireEvent.click(await screen.findByRole("radio", { name: "Vaults" }));
    act(() => modules.useVaultStore.setState({ autoConnectError: "Could not reach the server" }));
    const error = await waitFor(() => {
      const el = document.querySelector<HTMLElement>("[data-cv-auto-connect-error]");
      expect(el).not.toBeNull();
      return el!;
    });
    expect(error.textContent).toContain("Could not reach the server");
    expect(within(error).getByRole("button", { name: "Retry" })).toBeInTheDocument();
    expect(error.closest("[data-cv-app-shell]")).not.toBeNull();
    act(() => modules.useVaultStore.setState({ autoConnectError: null }));
  });

  it("opens Settings from the conduit:settings event", async () => {
    await renderNoVault();
    document.dispatchEvent(new CustomEvent("conduit:settings"));
    await waitFor(() => expect(document.querySelector("[data-cv-settings]")).not.toBeNull());
  });

  it("opens Settings on the Chats and agents tab from the external agents notice event", async () => {
    await renderNoVault();
    document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "ai/agent" } }));
    await waitFor(() => expect(document.querySelector("[data-cv-settings]")).not.toBeNull());
  });

  it("opens the per-vault Settings pages with a note when no vault is open", async () => {
    await renderNoVault();
    document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "backup" } }));
    expect(await screen.findByText("No vault is open. Open a vault to change its settings.")).toBeInTheDocument();
  });

  it("opens Settings on the vault named in the event", async () => {
    stubElectron("local", { replies: OPEN_VAULT });
    renderApp();
    await mainLayoutShown();
    const view = (id: string, displayName: string) => ({ id, kind: "personal" as const, name: null, teamId: null, path: `/v/${displayName}.conduit`, displayName, unlocked: true, lockedReason: null });
    act(() => modules.useVaultStore.setState({ openVaults: [view("L-work", "Work"), view("L-home", "Home")], activeVaultId: "L-work" }));
    document.dispatchEvent(new CustomEvent("conduit:settings", { detail: { tab: "security", vaultId: "L-home" } }));
    const picker = (await screen.findByLabelText("Vault")) as HTMLSelectElement;
    expect(picker.value).toBe("L-home");
  });

  it("tells the toast overlay a dialog is open, so the stack moves off the dialog's footer buttons", async () => {
    await renderNoVault();
    const pushes = () => (window.electron.send as unknown as { mock: { calls: unknown[][] } }).mock.calls.filter(([c]) => c === "overlay:push-state").map(([, s]) => (s as { dialogOpen?: boolean }).dialogOpen);
    document.dispatchEvent(new CustomEvent("conduit:settings"));
    await waitFor(() => expect(pushes()[pushes().length - 1]).toBe(true));
    fireEvent.keyDown(document.body, { key: "Escape" });
    await waitFor(() => expect(pushes()[pushes().length - 1]).toBe(false));
  });

  it("opens What's New and About", async () => {
    await renderNoVault();
    document.dispatchEvent(new CustomEvent("conduit:whats-new"));
    await waitFor(() => expect(screen.getByRole("dialog", { name: /what.s new/i })).toBeInTheDocument());
  });

  it("opens Settings from the Settings button of the account footer", async () => {
    await renderNoVault();
    fireEvent.click(await screen.findByRole("button", { name: "Settings" }));
    await waitFor(() => expect(document.querySelector("[data-cv-settings]")).not.toBeNull());
  });
});

describe("the collapsed Vaults pane", () => {
  const NO_VAULT = { vault_exists: false, settings_get: { onboarding_completed: true }, team_check_invitations: [] };
  const savedVaultsOpen = () => localStorage.getItem("conduit:vault-panel-open");
  const openView = (id: string) => ({ id, kind: "personal" as const, name: null, teamId: null, path: `/v/${id}.conduit`, displayName: id, unlocked: true, lockedReason: null });

  // The store saves each change, so this is what a user who collapsed the pane last run has.
  function collapseVaults(): void {
    act(() => modules.useShellStore.setState({ vaultsOpen: false }));
    expect(savedVaultsOpen()).toBe("false");
  }

  beforeEach(() => {
    localStorage.clear();
    modules.useShellStore.setState({ chatsOpen: true, vaultsOpen: true, railView: "chats" });
  });

  it("stays collapsed when Conduit starts with no vault open", async () => {
    collapseVaults();
    stubElectron("local", { replies: NO_VAULT });
    renderApp();
    await mainLayoutShown();
    expect(modules.useShellStore.getState().vaultsOpen).toBe(false);
    expect(savedVaultsOpen()).toBe("false");
  });

  it("stays collapsed when the last open vault is closed or locked", async () => {
    stubElectron("local", { replies: OPEN_VAULT });
    renderApp();
    await mainLayoutShown();
    act(() => modules.useVaultStore.setState({ openVaults: [openView("Work")], activeVaultId: "Work" }));
    collapseVaults();
    act(() => modules.useVaultStore.setState({ openVaults: [], activeVaultId: null }));
    expect(modules.useShellStore.getState().vaultsOpen).toBe(false);
    expect(savedVaultsOpen()).toBe("false");
  });
});

describe("a startup team vault that does not connect", () => {
  const NO_VAULT = { vault_exists: false, settings_get: { onboarding_completed: true }, team_check_invitations: [] };

  type Sent = { mock: { calls: unknown[][] } };

  function errorToasts(): SerializedToast[] {
    const pushes = (window.electron.send as unknown as Sent).mock.calls.filter(([channel]) => channel === "overlay:push-state");
    return (pushes[pushes.length - 1]?.[1] as OverlayState).toasts.filter((t) => t.type === "error" && !t.exiting);
  }

  async function renderNoVault(shell: { vaultsOpen: boolean; railView: "chats" | "vaults" }): Promise<void> {
    modules.useShellStore.setState({ chatsOpen: true, ...shell });
    stubElectron("local", { replies: NO_VAULT });
    renderApp();
    await mainLayoutShown();
  }

  const connectFails = (error: string) => act(() => modules.useVaultStore.setState({ autoConnectError: error }));

  it.each([
    ["collapsed", { vaultsOpen: false, railView: "vaults" as const }],
    ["behind the chats in a narrow window", { vaultsOpen: true, railView: "chats" as const }],
  ])("says so with Retry when the Vaults pane is %s", async (_case, shell) => {
    await renderNoVault(shell);
    connectFails("Could not reach the server");
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    expect(errorToasts()[0]).toMatchObject({ title: "Couldn't open the team vault", message: "Could not reach the server", persistent: true });
    expect(errorToasts()[0].actions?.map((a) => a.label)).toEqual(["Retry"]);
  });

  it("leaves it to the Vaults pane while the pane is visible", async () => {
    await renderNoVault({ vaultsOpen: true, railView: "vaults" });
    connectFails("Could not reach the server");
    await waitFor(() => expect(document.querySelector("[data-cv-auto-connect-error]")).not.toBeNull());
    expect(errorToasts()).toHaveLength(0);
  });

  it("takes the toast down once the error is cleared", async () => {
    await renderNoVault({ vaultsOpen: false, railView: "vaults" });
    connectFails("Could not reach the server");
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    act(() => modules.useVaultStore.setState({ autoConnectError: null }));
    await waitFor(() => expect(errorToasts()).toHaveLength(0));
  });

  it("takes the toast down when the pane is shown, and does not raise it again on collapse", async () => {
    await renderNoVault({ vaultsOpen: false, railView: "vaults" });
    connectFails("Could not reach the server");
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    act(() => modules.useShellStore.getState().showVaults());
    await waitFor(() => expect(errorToasts()).toHaveLength(0));
    act(() => modules.useShellStore.getState().toggleVaults());
    expect(errorToasts()).toHaveLength(0);
  });

  it("says so again when Retry fails the same way", async () => {
    await renderNoVault({ vaultsOpen: false, railView: "vaults" });
    connectFails("Could not reach the server");
    await waitFor(() => expect(errorToasts()).toHaveLength(1));
    const [first] = errorToasts();

    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((channel, args) => {
      if (channel === "settings_get") return Promise.resolve({ onboarding_completed: true, last_vault_type: "team", last_team_vault_id: "t1" });
      if (channel === "team_vault_open") return Promise.reject(new Error("Could not reach the server"));
      return answer(channel, args);
    });
    const overlay = (window.electron.on as unknown as Sent).mock.calls.filter(([channel]) => channel === "overlay:action-clicked");
    const clickToastAction = overlay[overlay.length - 1][1] as (data: { actionId: string }) => void;
    act(() => clickToastAction({ actionId: first.actions![0].id }));

    await waitFor(() => {
      expect(errorToasts()).toHaveLength(1);
      expect(errorToasts()[0].id).not.toBe(first.id);
    });
    expect(invoke).toHaveBeenCalledWith("team_vault_open", { teamVaultId: "t1" });
    expect(errorToasts()[0].message).toBe("Could not reach the server");
  });
});

describe("changes that exist only on this device, with no vault open", () => {
  type Sent = { mock: { calls: unknown[][] } };

  const unsynced = (...names: string[]) => ({
    enabled: false, killSwitch: false, vault: null, status: null, deviceLimit: null, sideFiles: [], notices: [], softLocked: false, ownership: null, deviceCap: null,
    pendingVaults: names.map((name) => ({ lineageId: `lin-${name}`, sharedPath: null, fileName: `${name}.conduit` })),
  });

  function warningToasts(): SerializedToast[] {
    const pushes = (window.electron.send as unknown as Sent).mock.calls.filter(([channel]) => channel === "overlay:push-state");
    return (pushes[pushes.length - 1]?.[1] as OverlayState).toasts.filter((t) => t.type === "warning" && !t.exiting);
  }

  async function renderNoVault(vaultsOpen: boolean, sync: object): Promise<void> {
    modules.useShellStore.setState({ chatsOpen: true, vaultsOpen, railView: "vaults" });
    stubElectron("local", { replies: { vault_exists: false, settings_get: { onboarding_completed: true }, team_check_invitations: [], sync_get_state: sync } });
    renderApp();
    await mainLayoutShown();
    await waitFor(() => expect(modules.useSyncStore.getState().state).not.toBeNull());
  }

  const clickAction = (actionId: string) => {
    const listeners = (window.electron.on as unknown as Sent).mock.calls.filter(([channel]) => channel === "overlay:action-clicked");
    act(() => (listeners[listeners.length - 1][1] as (data: { actionId: string }) => void)({ actionId }));
  };

  it("warns while the Vaults pane is collapsed, and Show vaults brings it forward", async () => {
    await renderNoVault(false, unsynced("Work", "Home"));
    await waitFor(() => expect(warningToasts()).toHaveLength(1));
    const [warning] = warningToasts();
    expect(warning).toMatchObject({ title: "Changes not yet synced", message: "Changes to 'Work' exist only on this device. Changes to 'Home' exist only on this device.", persistent: true });
    expect(warning.actions?.map((a) => a.label)).toEqual(["Show vaults"]);
    clickAction(warning.actions![0].id);
    expect(modules.useShellStore.getState().vaultsOpen).toBe(true);
    await waitFor(() => expect(warningToasts()).toHaveLength(0));
  });

  it("leaves it to the pane while the pane is visible, then and after a collapse", async () => {
    await renderNoVault(true, unsynced("Work"));
    await waitFor(() => expect(document.querySelector("[data-cv-no-vault]")?.textContent).toContain("Changes to 'Work' exist only on this device."));
    act(() => modules.useShellStore.getState().toggleVaults());
    expect(warningToasts()).toHaveLength(0);
  });

  it("says nothing while sync is on", async () => {
    await renderNoVault(false, { ...unsynced("Work"), enabled: true });
    expect(warningToasts()).toHaveLength(0);
  });

  it("waits for startup to finish and for no vault to be open", async () => {
    await renderNoVault(false, { ...unsynced(), pendingVaults: [] });
    act(() => {
      modules.useStartupVaultStore.setState({ opening: { text: "Opening...", cancellable: false } });
      modules.useSyncStore.setState({ state: unsynced("Work") as never });
    });
    expect(warningToasts()).toHaveLength(0);
    const open = { id: "Home", kind: "personal" as const, name: null, teamId: null, path: "/v/Home.conduit", displayName: "Home", unlocked: true, lockedReason: null };
    act(() => {
      modules.useVaultStore.setState({ openVaults: [open], activeVaultId: "Home" });
      modules.useStartupVaultStore.setState({ opening: null });
    });
    expect(warningToasts()).toHaveLength(0);
    act(() => modules.useVaultStore.setState({ openVaults: [], activeVaultId: null }));
    await waitFor(() => expect(warningToasts()).toHaveLength(1));
  });
});

describe("the unlock form", () => {
  it("starts fresh on each request, even while one is still showing", async () => {
    stubElectron("local", { replies: { vault_exists: true, vault_get_path: "/tmp/Acme.conduit", settings_get: { onboarding_completed: true }, team_check_invitations: [] } });
    renderApp();
    await mainLayoutShown();
    act(() => void document.dispatchEvent(new CustomEvent("conduit:unlock-vault")));
    const typed = (await screen.findByPlaceholderText("Enter master password")) as HTMLInputElement;
    fireEvent.change(typed, { target: { value: "half typed" } });
    expect(typed.value).toBe("half typed");
    act(() => void document.dispatchEvent(new CustomEvent("conduit:unlock-vault")));
    await waitFor(() => expect((screen.getByPlaceholderText("Enter master password") as HTMLInputElement).value).toBe(""));
  });
});

describe("a remote desktop whose server stops", () => {
  let store: typeof import("./stores/sessionStore").useSessionStore;
  let entryStore: typeof import("./stores/entryStore").useEntryStore;
  let StatusDot: typeof import("./components/sessions/SessionStatusDot").default;
  const listeners = new Map<string, Set<(payload: unknown) => void>>();

  beforeAll(async () => {
    stubElectron(null);
    store = (await import("./stores/sessionStore")).useSessionStore;
    entryStore = (await import("./stores/entryStore")).useEntryStore;
    StatusDot = (await import("./components/sessions/SessionStatusDot")).default;
    vi.unstubAllGlobals();
  });

  const emit = (channel: string, payload: unknown) => act(async () => [...(listeners.get(channel) ?? [])].forEach((l) => l(payload)));
  const stop = (error: string | null, sessionId = "r1") => emit("rdp:status", { sessionId, status: "disconnected", error });
  const tab = () => store.getState().sessions.find((s) => s.id === "r1");

  /** `views: false` leaves App on its loading screen, so the tab has no view anywhere. */
  async function open(more: Partial<import("./stores/sessionStore").Session> = {}, { views = true } = {}): Promise<void> {
    listeners.clear();
    stubElectron("local", { replies: OPEN_VAULT, ...(views ? {} : { pending: new Promise(() => {}) }) });
    vi.mocked(window.electron.on).mockImplementation((channel: string, listener: (payload: unknown) => void) => {
      const own = listeners.get(channel) ?? new Set();
      listeners.set(channel, own.add(listener));
      return () => void own.delete(listener);
    });
    vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
    renderApp();
    if (views) await mainLayoutShown();
    act(() => store.getState().addSession({ id: "r1", type: "rdp", title: "DC-01", status: "connected", entryId: "r1", ...more }));
  }

  afterEach(() => {
    vi.useRealTimers();
    act(() => store.getState().clearAll());
  });

  /** A chat's session: its view stays in the page, out of sight, while another tab is in front. */
  const unseen = { chatId: "c1" };

  it.each([["out of sight", { views: true }], ["with no view at all", { views: false }]] as const)("marks a tab %s as dropped", async (_, how) => {
    await open(unseen, how);
    expect(document.querySelector('[data-cv-session-screen="r1"]') === null).toBe(!how.views);
    await stop("Process exited with code 1");
    expect(tab()).toMatchObject({ status: "disconnected", error: "Process exited with code 1" });
    const { container } = render(<StatusDot session={tab()!} />);
    expect(container.firstElementChild).toHaveAttribute("data-cv-state", "disconnected");
  });

  it("keeps no error when the server ends the session cleanly, so the history does not call it dropped", async () => {
    await open(unseen);
    await stop(null);
    expect(tab()).toMatchObject({ status: "disconnected", error: null });
  });

  it("closes the tab when the person signed out, asking the main process to let go of it", async () => {
    await open(unseen);
    await emit("rdp:status", { sessionId: "r1", status: "disconnected", error: null, ended: true });
    expect(tab()).toBeUndefined();
    expect(invoke).toHaveBeenCalledWith("rdp_disconnect", { sessionId: "r1" });
  });

  it("shows one error page, with the view's own words", async () => {
    await open();
    await stop(null);
    expect(screen.getAllByText("Connection error")).toHaveLength(1);
    expect(screen.getByText("Session disconnected")).toBeInTheDocument();
    expect(tab()).toMatchObject({ status: "disconnected" });
  });

  it.each(["connecting", "connected"] as const)("is not a failure while the tab is reconnecting (%s)", async (status) => {
    await open({ ...unseen, status, metadata: { reconnecting: true } });
    await stop("Process exited with code 1");
    expect(tab()).toMatchObject({ status });
    expect(tab()?.error).toBeFalsy();
  });

  it("goes connecting and then connected on Reconnect, with the error gone", async () => {
    await open(unseen);
    act(() => entryStore.setState({ entries: [{ id: "r1", name: "DC-01", entry_type: "rdp", folder_id: null, sort_order: 0, host: "10.0.0.5", port: 3389, credential_id: null, username: null, domain: null, icon: null, color: null, config: {}, tags: [], is_favorite: false, created_at: "", updated_at: "" } as never] }));
    await stop("Process exited with code 1");
    expect(tab()?.status).toBe("disconnected");
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((channel, args) => (channel === "rdp_connect" ? Promise.resolve({ sessionId: "r1", width: 800, height: 600 }) : answer(channel, args)));
    vi.useFakeTimers();
    let done!: Promise<void>;
    act(() => void (done = entryStore.getState().reconnectSession("r1")));
    expect(tab()).toMatchObject({ status: "connecting", error: null, metadata: { reconnecting: true } });
    await act(async () => {
      await vi.advanceTimersByTimeAsync(3000);
      await done;
    });
    expect(tab()).toMatchObject({ status: "connected", error: null, metadata: { reconnecting: false } });
  });

  it("closes the tab when it is closed, though the connection says goodbye while closing", async () => {
    await open(unseen);
    const answer = invoke.getMockImplementation()!;
    invoke.mockImplementation((channel, args) => {
      if (channel !== "rdp_disconnect") return answer(channel, args);
      [...(listeners.get("rdp:status") ?? [])].forEach((l) => l({ sessionId: "r1", status: "disconnected", error: null }));
      return Promise.resolve(null);
    });
    await act(() => store.getState().closeSession("r1"));
    expect(tab()).toBeUndefined();
    await stop(null);
    expect(tab()).toBeUndefined();
  });

  it("leaves a tab of another session alone", async () => {
    await open(unseen);
    await stop("gone", "r2");
    expect(tab()?.status).toBe("connected");
  });
});
