import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act, within } from "@testing-library/react";
import type { ReactElement } from "react";
import VaultSettingsDialog from "../VaultSettingsDialog";
import CreateTeamVaultDialog from "../CreateTeamVaultDialog";
import TeamVaultUnlock from "../TeamVaultUnlock";
import DeviceSetupDialog from "../DeviceSetupDialog";
import DeviceAuthApprovalDialog from "../DeviceAuthApprovalDialog";
import AuditLogViewer from "../AuditLogViewer";
import CredentialPicker from "../CredentialPicker";
import PasswordHistoryDialog from "../PasswordHistoryDialog";
import { useTeamStore } from "../../../stores/teamStore";
import { useVaultStore } from "../../../stores/vaultStore";
import { useAuthStore } from "../../../stores/authStore";
import { useEntryStore } from "../../../stores/entryStore";
import type { CredentialMeta } from "../../../types/credential";

vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

type Reply = { value?: unknown; reject?: string; hang?: boolean };
let replies: Record<string, Reply> = {};
const invoke = vi.fn(async (channel: string) => {
  const reply = replies[channel];
  if (!reply && channel === "team_vault_admin_enabled") return true;
  if (reply?.hang) return new Promise(() => {});
  if (reply?.reject) throw new Error(reply.reject);
  return reply?.value;
});

const CREDENTIALS: CredentialMeta[] = [
  { id: "c1", name: "Domain Admin", username: "administrator", domain: "ACME", tags: ["prod"], credential_type: null, created_at: "2026-01-01" },
  { id: "c2", name: "Deploy Key", username: "deploy", domain: null, tags: [], credential_type: "ssh_key", created_at: "2026-01-02" },
];

const MEMBERS = [
  { user_id: "u1", role: "admin", user_email: "owner@acme.test", user_display_name: "Olivia Owner", created_at: "2026-01-01" },
  { user_id: "u2", role: "editor", user_email: "ed@acme.test", user_display_name: "Ed Editor", created_at: "2026-01-01" },
];

const TEAM = { id: "t1", name: "Acme", slug: "acme", owner_id: "u1", max_seats: 5, created_at: "", updated_at: "" };

async function show(ui: ReactElement) {
  const result = render(ui);
  await act(async () => {});
  return result;
}

function dialog(): HTMLElement {
  return screen.getByRole("dialog");
}

function title(): string {
  return within(dialog()).getByRole("heading", { level: 2 }).textContent ?? "";
}

function footer(): string[] {
  const bar = dialog().querySelector("[data-cv-dialog-footer]");
  return Array.from(bar?.querySelectorAll("button") ?? []).map((b) => b.textContent?.trim() ?? "");
}

function headerClose(): HTMLElement | null {
  return dialog().querySelector('button[aria-label="Close"]');
}

function pressEscape() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: "Escape" });
}

function clickScrim() {
  const scrim = dialog().parentElement as HTMLElement;
  fireEvent.mouseDown(scrim);
  fireEvent.click(scrim);
}

/** Spec 3.12.1: Escape, a scrim click and the close button's presence, per dialog. */
function expectCloseBehavior(onClose: ReturnType<typeof vi.fn>, { escape, scrim, button }: { escape: boolean; scrim: boolean; button: boolean }) {
  expect(headerClose() !== null).toBe(button);
  clickScrim();
  expect(onClose).toHaveBeenCalledTimes(scrim ? 1 : 0);
  onClose.mockClear();
  pressEscape();
  expect(onClose).toHaveBeenCalledTimes(escape ? 1 : 0);
}

beforeEach(() => {
  replies = {};
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => {}), removeListener: vi.fn() };
});

afterEach(() => {
  cleanup();
  invoke.mockClear();
  useTeamStore.getState().reset();
  useVaultStore.setState({ isUnlocked: false, credentials: [], vaultType: "personal", teamVaultId: null });
  useAuthStore.setState({ user: null, profile: null });
});

describe("CreateTeamVaultDialog", () => {
  it("explains the pause before asking for a new identity key", async () => {
    replies = { team_vault_admin_enabled: { value: false } };
    await show(<CreateTeamVaultDialog onClose={vi.fn()} />);
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    expect(footer()).toEqual(["Close"]);
    expect(invoke.mock.calls.map(([name]) => name)).toEqual(["team_vault_admin_enabled"]);
  });

  it("asks for an identity key first: Cancel then Generate identity key; no close button, no Escape, no scrim", async () => {
    replies = { identity_key_exists: { value: false } };
    const onClose = vi.fn();
    await show(<CreateTeamVaultDialog onClose={onClose} />);
    expect(title()).toBe("Create team vault");
    expect(screen.getByText("Only team members you add can open it.")).toBeInTheDocument();
    expect(screen.getByText(/creates a key for this device/)).toBeInTheDocument();
    expect(footer()).toEqual(["Cancel", "Generate identity key"]);
    expectCloseBehavior(onClose, { escape: false, scrim: false, button: false });
  });

  it("shows the Name and Description fields with Cancel then Create vault, disabled until a name is typed", async () => {
    replies = { identity_key_exists: { value: true } };
    await show(<CreateTeamVaultDialog onClose={vi.fn()} />);
    const name = screen.getByLabelText("Name");
    expect(name).toHaveAttribute("placeholder", "e.g. Production credentials");
    expect(screen.getByPlaceholderText("Brief description of what this vault contains")).toBeInTheDocument();
    expect(screen.getByText("(optional)")).toBeInTheDocument();
    expect(footer()).toEqual(["Cancel", "Create vault"]);
    expect(screen.getByRole("button", { name: "Create vault" })).toBeDisabled();
    fireEvent.change(name, { target: { value: "Prod" } });
    expect(screen.getByRole("button", { name: "Create vault" })).toBeEnabled();
  });
});

describe("TeamVaultUnlock", () => {
  it("shows the connecting state with Cancel only; no close button, no Escape, no scrim", async () => {
    replies = { team_vault_open: { hang: true } };
    const onCancel = vi.fn();
    await show(<TeamVaultUnlock teamVaultId="tv1" vaultName="Acme Team Vault" onSuccess={vi.fn()} onCancel={onCancel} />);
    expect(title()).toBe("Open team vault");
    expect(screen.getByText("Acme Team Vault")).toBeInTheDocument();
    expect(screen.getByText("Connecting to team vault...")).toBeInTheDocument();
    expect(footer()).toEqual(["Cancel"]);
    expectCloseBehavior(onCancel, { escape: false, scrim: false, button: false });
  });

  it("shows the error with Cancel then Try again", async () => {
    replies = { team_vault_open: { reject: "Network unreachable" } };
    await show(<TeamVaultUnlock teamVaultId="tv1" vaultName="Acme Team Vault" onSuccess={vi.fn()} onCancel={vi.fn()} />);
    expect(dialog().querySelector("[data-cv-error]")?.textContent).toBe("Network unreachable");
    expect(footer()).toEqual(["Cancel", "Try again"]);
  });
});

describe("DeviceSetupDialog", () => {
  it("first time: Skip for now then Generate identity key; no close button, no Escape, no scrim", async () => {
    replies = { identity_key_has_backup: { value: false } };
    const onSkip = vi.fn();
    await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={onSkip} />);
    expect(title()).toBe("Set up team access");
    expect(screen.getByText("Set up this device to open team vaults.")).toBeInTheDocument();
    expect(footer()).toEqual(["Skip for now", "Generate identity key"]);
    expectCloseBehavior(onSkip, { escape: false, scrim: false, button: false });
  });

  it("with a backup: the two recovery options in order, then the passphrase field with Back then Recover", async () => {
    replies = { identity_key_has_backup: { value: true } };
    await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={vi.fn()} />);
    const options = within(dialog())
      .getAllByRole("button")
      .map((b) => b.textContent);
    expect(options.indexOf("Enter recovery passphraseUse the recovery passphrase you saved")).toBeLessThan(
      options.indexOf("Approve from another deviceApprove access from a device you already use"),
    );
    expect(footer()).toEqual(["Skip for now"]);
    fireEvent.click(screen.getByRole("button", { name: /Enter recovery passphrase/ }));
    expect(screen.getByPlaceholderText("XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX")).toBeInTheDocument();
    expect(footer()).toEqual(["Back", "Recover"]);
    expect(screen.getByRole("button", { name: "Recover" })).toBeDisabled();
  });

  it("on a computer with no system keyring, says the team key is kept only until Conduit quits", async () => {
    const NOTE = "This computer has no system keyring, so Conduit keeps your team key only until it quits. You'll recover it again each time Conduit starts.";
    for (const hasBackup of [false, true]) {
      replies = { identity_key_has_backup: { value: hasBackup }, key_store_status: { value: { usable: false, reason: "weak" } } };
      await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={vi.fn()} />);
      expect(within(dialog()).getByText(NOTE)).toBeInTheDocument();
      cleanup();
    }
    replies = { identity_key_has_backup: { value: true }, key_store_status: { value: { usable: false, reason: "no-key" } } };
    await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={vi.fn()} />);
    expect(within(dialog()).queryByText(NOTE)).toBeNull();
    expect(within(dialog()).getByText(/got no key .* comes back when you quit Conduit and open it again/)).toBeInTheDocument();
    cleanup();
    replies = { identity_key_has_backup: { value: true }, key_store_status: { value: { usable: true, reason: "ok" } } };
    await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={vi.fn()} />);
    expect(within(dialog()).queryByText(NOTE)).toBeNull();
  });

  it("asking another device: shows the code to type there while it waits", async () => {
    replies = { identity_key_has_backup: { value: true }, device_auth_request: { value: { requestId: "r1", code: "AB12 CD34 EF56" } }, device_auth_check: { value: { status: "pending" } } };
    await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Approve from another device/ }));
    });
    expect(screen.getByText("Waiting for approval...")).toBeInTheDocument();
    expect(screen.getByTestId("device-auth-code")).toHaveTextContent("AB12 CD34 EF56");
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    });
  });
});

describe("the safety number a new device asks about", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  const NUMBER = "AAAA BBBB CCCC DDDD EEEE";
  async function asked(onComplete = vi.fn()) {
    replies = { identity_key_has_backup: { value: true }, device_auth_request: { value: { requestId: "r1", code: "AB12 CD34 EF56" } }, device_auth_check: { value: { status: "approved", fingerprint: NUMBER } }, device_auth_confirm: { value: { status: "done" } } };
    await show(<DeviceSetupDialog onComplete={onComplete} onSkip={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Approve from another device/ }));
    });
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    return onComplete;
  }
  const answer = (name: string) => act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });

  it("is shown with where to find it on the other device, before the device is set up", async () => {
    const onComplete = await asked();
    expect(screen.getByTestId("received-safety-number")).toHaveTextContent(NUMBER);
    expect(screen.getByText(/Settings > Team/)).toBeInTheDocument();
    expect(footer()).toEqual(["It doesn't match", "It matches, use it"]);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(invoke).not.toHaveBeenCalledWith("device_auth_confirm", expect.anything());
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("can be copied, without answering the question", async () => {
    const writeText = vi.fn(async () => {});
    Object.defineProperty(navigator, "clipboard", { configurable: true, value: { writeText } });
    await asked();
    await answer("Copy safety number");
    expect(writeText).toHaveBeenCalledWith(NUMBER);
    expect(screen.getByTestId("received-safety-number").textContent).toBe(NUMBER);
    expect(invoke).not.toHaveBeenCalledWith("device_auth_confirm", expect.anything());
  });

  it("finishes the setup after a yes", async () => {
    const onComplete = await asked();
    await answer("It matches, use it");
    expect(invoke).toHaveBeenCalledWith("device_auth_confirm", { requestId: "r1", matches: true });
    expect(screen.getByText("This device is set up")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(1_500));
    expect(onComplete).toHaveBeenCalled();
  });

  it("says what to do after a no, and saves nothing", async () => {
    const onComplete = await asked();
    await answer("It doesn't match");
    expect(invoke).toHaveBeenCalledWith("device_auth_confirm", { requestId: "r1", matches: false });
    expect(screen.getByText("The safety numbers don't match")).toBeInTheDocument();
    expect(screen.getByText(/Nothing was saved on this device/)).toBeInTheDocument();
    expect(footer()).toEqual(["Back", "Skip for now"]);
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(onComplete).not.toHaveBeenCalled();
    await answer("Back");
    expect(screen.getByRole("button", { name: /Enter recovery passphrase/ })).toBeInTheDocument();
  });

  it("says so when the answer came too late", async () => {
    const onComplete = await asked();
    replies.device_auth_confirm = { value: { status: "expired" } };
    await answer("It matches, use it");
    expect(screen.getByText("This request ran out. Ask again.")).toBeInTheDocument();
    await act(() => vi.advanceTimersByTimeAsync(10_000));
    expect(onComplete).not.toHaveBeenCalled();
  });

  it("keeps the question, with the reason, when the device could not be registered", async () => {
    await asked();
    replies.device_auth_confirm = { reject: "Failed to register device: offline" };
    await answer("It matches, use it");
    expect(screen.getByText("Failed to register device: offline")).toBeInTheDocument();
    expect(footer()).toEqual(["It doesn't match", "It matches, use it"]);
  });
});

describe("a request for the team key that runs out", () => {
  beforeEach(() => void vi.useFakeTimers());
  afterEach(() => void vi.useRealTimers());

  it.each([
    ["expired", "This request ran out. Ask again."],
    ["failed", "The other device's answer couldn't be opened. Ask again."],
  ])("ends the wait on the new device when it is %s, also after a check that failed", async (status, message) => {
    replies = { identity_key_has_backup: { value: true }, device_auth_request: { value: { requestId: "r1", code: "AB12 CD34 EF56" } }, device_auth_check: { reject: "offline" } };
    await show(<DeviceSetupDialog onComplete={vi.fn()} onSkip={vi.fn()} />);
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: /Approve from another device/ }));
    });
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByText("Waiting for approval...")).toBeInTheDocument();
    replies.device_auth_check = { value: { status } };
    await act(() => vi.advanceTimersByTimeAsync(3_000));
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(footer()).toEqual(["Back", "Skip for now"]);
  });

  it("is said in the approving window, which can then only be closed", async () => {
    const onClose = vi.fn();
    await show(<DeviceAuthApprovalDialog remainingMs={60_000} requestId="r1" deviceName="Laptop" onClose={onClose} />);
    await act(() => vi.advanceTimersByTimeAsync(59_999));
    expect(footer()).toEqual(["Deny", "Approve"]);
    await act(() => vi.advanceTimersByTimeAsync(1));
    expect(screen.getByText("This request ran out. Ask again on the new device.")).toBeInTheDocument();
    expect(footer()).toEqual(["Close"]);
    expectCloseBehavior(onClose, { escape: true, scrim: false, button: true });
  });
});

describe("DeviceAuthApprovalDialog", () => {
  it("names the device, offers Deny then Approve; no close button, no Escape, no scrim", async () => {
    const onClose = vi.fn();
    await show(<DeviceAuthApprovalDialog remainingMs={600_000} requestId="r1" deviceName="Chris MacBook Pro" onClose={onClose} />);
    expect(title()).toBe("Approve a new device");
    expect(screen.getByText("Chris MacBook Pro")).toBeInTheDocument();
    expect(footer()).toEqual(["Deny", "Approve"]);
    expect(screen.getByText("No code on the new device? Update Conduit there, or sign in there with your recovery passphrase.")).toBeInTheDocument();
    expectCloseBehavior(onClose, { escape: false, scrim: false, button: false });
  });

  it.each([
    ["Deny", "device_auth_deny", "This request was already answered."],
    ["Approve", "device_auth_approve", "Failed to approve request: fetch failed"],
  ])("says why %s failed and can then be closed", async (button, channel, message) => {
    replies = { [channel]: { reject: message } };
    const onClose = vi.fn();
    await show(<DeviceAuthApprovalDialog remainingMs={600_000} requestId="r1" deviceName="Laptop" onClose={onClose} />);
    fireEvent.change(screen.getByPlaceholderText("XXXX XXXX XXXX"), { target: { value: "ab12" } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: button }));
    });
    expect(screen.getByText(message)).toBeInTheDocument();
    expect(footer()).toEqual(["Close", "Deny", "Approve"]);
    expectCloseBehavior(onClose, { escape: true, scrim: false, button: true });
  });

  it("can be closed when no answer comes", async () => {
    vi.useFakeTimers();
    try {
      replies = { device_auth_deny: { hang: true } };
      const onClose = vi.fn();
      await show(<DeviceAuthApprovalDialog remainingMs={600_000} requestId="r1" deviceName="Laptop" onClose={onClose} />);
      fireEvent.click(screen.getByRole("button", { name: "Deny" }));
      expect(footer()).toEqual(["Deny", "Approve"]);
      await act(() => vi.advanceTimersByTimeAsync(10_000));
      expect(screen.getByText("No answer yet. You can close this window. Your choice may still go through.")).toBeInTheDocument();
      expectCloseBehavior(onClose, { escape: true, scrim: false, button: true });
    } finally {
      vi.useRealTimers();
    }
  });

  it("approves the request only with the code the new device shows", async () => {
    await show(<DeviceAuthApprovalDialog remainingMs={600_000} requestId="r1" deviceName="Laptop" onClose={vi.fn()} />);
    expect(screen.getByRole("button", { name: "Approve" })).toBeDisabled();
    fireEvent.change(screen.getByPlaceholderText("XXXX XXXX XXXX"), { target: { value: " ab12 cd34 ef56 " } });
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Approve" }));
    });
    expect(invoke).toHaveBeenCalledWith("device_auth_approve", { requestId: "r1", code: "ab12 cd34 ef56" });
    expect(screen.getByText("Device approved")).toBeInTheDocument();
  });
});

describe("VaultSettingsDialog", () => {
  beforeEach(() => {
    replies = { team_vault_list_members: { value: MEMBERS }, team_get_members: { value: [] }, team_audit_log: { value: [] } };
    useVaultStore.setState({ vaultType: "team", teamVaultId: "tv1" });
    useTeamStore.setState({ team: TEAM, myRole: "admin", teamVaults: [{ id: "tv1", team_id: "t1", name: "Acme Team Vault", description: null, created_by: "u1", member_count: 2, created_at: "", updated_at: "" }] });
    useAuthStore.setState({ user: { id: "u1", email: "owner@acme.test" } as never });
  });

  describe("a folder's overrides", () => {
    const LIST = "team_vault_list_folder_permissions";
    const removeEd = async () => {
      useEntryStore.setState({ folders: [{ id: "f1", name: "Servers", parent_id: null } as never] });
      replies[LIST] = { value: [{ id: "p1", folder_id: "f1", user_id: "u2", role: "viewer", user_display_name: "Ed Editor" }] };
      replies.team_vault_remove_folder_permission = { reject: "No permission was removed." };
      await show(<VaultSettingsDialog initialFolderId="f1" onClose={vi.fn()} />);
      return screen.getByRole("button", { name: "Remove override" });
    };
    afterEach(() => useEntryStore.setState({ folders: [] }));

    it("are read again when one was already gone", async () => {
      const remove = await removeEd();
      replies[LIST] = { value: [] };
      await act(async () => {
        fireEvent.click(remove);
      });
      expect(screen.getByText("No permission was removed.")).toBeInTheDocument();
      expect(screen.queryByRole("button", { name: "Remove override" })).toBeNull();
    });

    it("stay on screen when they cannot be read", async () => {
      const remove = await removeEd();
      replies[LIST] = { reject: "Failed to list permissions: offline" };
      await act(async () => {
        fireEvent.click(remove);
      });
      expect(screen.getByText("Failed to list permissions: offline")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Remove override" })).toBeInTheDocument();
    });
  });

  it.each([{ value: false }, { reject: "offline" }])("shows members but no admin actions when the service is unavailable (%o)", async (reply) => {
    replies.team_vault_admin_enabled = reply;
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    expect(screen.getByText(/temporarily unavailable/i)).toBeInTheDocument();
    expect(screen.getByText("Ed Editor")).toBeInTheDocument();
    expect(screen.queryByRole("combobox")).toBeNull();
    for (const name of ["Add team member", "Remove member", "Rotate key"]) {
      expect(screen.queryByRole("button", { name })).toBeNull();
    }
    expect(invoke.mock.calls.map(([name]) => name)).not.toContain("team_vault_waiting_admins");
  });

  it("keeps its title, vault name, nav order and Done; close button only, no Escape, no scrim", async () => {
    const onClose = vi.fn();
    await show(<VaultSettingsDialog onClose={onClose} />);
    expect(title()).toBe("Vault settings");
    expect(screen.getByText("Acme Team Vault").closest("[data-cv-dialog-subtitle]")).not.toBeNull();
    const nav = within(dialog()).getByRole("navigation");
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["Members", "Permissions", "Activity"]);
    expect(within(nav).getByRole("button", { name: "Members" })).toHaveAttribute("data-selected");
    expect(screen.getByText("Olivia Owner")).toBeInTheDocument();
    expect(screen.getByText("Ed Editor")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Remove member" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add team member" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Rotate key" })).toBeInTheDocument();
    expect(footer()).toEqual(["Done"]);
    expectCloseBehavior(onClose, { escape: false, scrim: false, button: true });
  });

  it("puts Add team member above the list and the vault key in a Security row; every page keeps one body height", async () => {
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    const add = screen.getByRole("button", { name: "Add team member" });
    expect(add.compareDocumentPosition(screen.getByText("Olivia Owner")) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(screen.getByRole("heading", { name: "Security" })).toBeInTheDocument();
    expect(screen.getByText("Makes a new key; removed members lose access to new changes.")).toBeInTheDocument();

    const nav = within(dialog()).getByRole("navigation");
    const body = nav.parentElement as HTMLElement;
    expect(body.className).toContain("h-dialog-tabbed");
    for (const page of ["Permissions", "Activity", "Members"]) {
      await act(async () => {
        fireEvent.click(within(nav).getByRole("button", { name: page }));
      });
      expect(nav.parentElement).toBe(body);
      expect(body.className).toContain("h-dialog-tabbed");
    }
  });

  describe("before it rotates the key", () => {
    const OLIVIA = { userId: "u1", state: "trusted", fingerprint: "AAAA BBBB CCCC DDDD EEEE", compared: null };
    const ED = { userId: "u2", state: "trusted", fingerprint: "FFFF GGGG HHHH JJJJ KKKK", compared: { name: "Ed Editor", email: "ed@acme.test" } };
    const NIA = { userId: "u3", state: "trusted", fingerprint: "MMMM NNNN PPPP QQQQ RRRR", compared: { name: "Nia New", email: "nia@acme.test" } };
    const nia = { user_id: "u3", role: "viewer", user_email: "nia@acme.test", user_display_name: "Nia New", created_at: "2026-01-02" };
    const press = (name: string) => act(async () => void fireEvent.click(screen.getByRole("button", { name })));
    const rows = () => within(screen.getByTestId("new-key-members")).getAllByRole("listitem").map((li) => li.textContent);

    it("names everyone who gets the new key, as the members are now, with their safety numbers", async () => {
      await show(<VaultSettingsDialog onClose={vi.fn()} />);
      replies.team_vault_list_members = { value: [...MEMBERS, nia] };
      replies.team_identity_key_statuses = { value: [OLIVIA, ED, NIA] };
      await press("Rotate key");
      expect(screen.getByText("Give these 3 people the new vault key?")).toBeInTheDocument();
      expect(rows()).toEqual([
        "Olivia Owner (you)owner@acme.testSafety numberAAAA BBBB CCCC DDDD EEEE",
        "Ed Editored@acme.testSafety numberFFFF GGGG HHHH JJJJ KKKK",
        "Nia Newnia@acme.testSafety numberMMMM NNNN PPPP QQQQ RRRR",
      ]);
      expect(invoke.mock.calls.map(([name]) => name)).not.toContain("team_vault_rotate_key");
      await press("Cancel");
      expect(screen.queryByTestId("new-key-members")).toBeNull();

      replies.team_vault_rotate_key = { reject: "The members of this vault changed. Check the names again." };
      await press("Rotate key");
      await press("Give them the new key");
      expect(invoke).toHaveBeenCalledWith("team_vault_rotate_key", {
        teamVaultId: "tv1",
        members: [
          { userId: "u1", name: "Olivia Owner", email: "owner@acme.test", fingerprint: OLIVIA.fingerprint },
          { userId: "u2", name: "Ed Editor", email: "ed@acme.test", fingerprint: ED.fingerprint },
          { userId: "u3", name: "Nia New", email: "nia@acme.test", fingerprint: NIA.fingerprint },
        ],
      });
      expect(screen.getByText("The members of this vault changed. Check the names again.")).toBeInTheDocument();
      expect(screen.queryByTestId("new-key-members")).toBeNull();
    });

    it("shows the name a number was compared with beside the one of now, and waits until everyone is compared", async () => {
      replies.team_vault_list_members = { value: [...MEMBERS, nia] };
      replies.team_identity_key_statuses = {
        value: [OLIVIA, { ...ED, state: "renamed", compared: { name: "Bob Before", email: "bob@acme.test" } }, { ...NIA, state: "new", compared: null }],
      };
      await show(<VaultSettingsDialog onClose={vi.fn()} />);
      await press("Rotate key");
      expect(rows()[1]).toBe("Bob Beforebob@acme.testSafety numberFFFF GGGG HHHH JJJJ KKKKThe team now lists them as Ed Editor (ed@acme.test)");
      expect(screen.getByText("Ed Editor's name or email changed since you compared safety numbers. Compare them again first.")).toBeInTheDocument();
      expect(screen.getByText("Compare Nia New's safety number first.")).toBeInTheDocument();
      expect(screen.getByRole("button", { name: "Give them the new key" })).toBeDisabled();
    });

    it("shows no spinner while it waits for an answer, only while it rotates", async () => {
      await show(<VaultSettingsDialog onClose={vi.fn()} />);
      replies.team_identity_key_statuses = { value: [OLIVIA, { ...ED, state: "renamed", compared: { name: "Bob Before", email: "bob@acme.test" } }] };
      replies.team_vault_list_members = { value: MEMBERS };
      invoke.mockImplementationOnce(async () => {
        replies.team_vault_list_members = { hang: true };
        return MEMBERS;
      });
      const give = () => screen.getByRole("button", { name: "Give them the new key" });
      await press("Rotate key");
      expect(give()).toBeDisabled();
      expect(give()).not.toHaveAttribute("aria-busy");
      await press("Cancel");

      replies.team_vault_list_members = { value: MEMBERS };
      replies.team_identity_key_statuses = { value: [OLIVIA, ED] };
      replies.team_vault_rotate_key = { hang: true };
      await press("Rotate key");
      expect(give()).toBeEnabled();
      await press("Give them the new key");
      expect(give()).toHaveAttribute("aria-busy", "true");
    });

    it("asks nothing while the safety numbers cannot be read", async () => {
      await show(<VaultSettingsDialog onClose={vi.fn()} />);
      replies.team_identity_key_statuses = { reject: "offline" };
      await press("Rotate key");
      expect(screen.getByText("Couldn't read who is in this vault. Try again.")).toBeInTheDocument();
      expect(screen.queryByTestId("new-key-members")).toBeNull();
    });
  });

  it("asks to compare again under a new name or email, showing both, and saves the one on screen", async () => {
    const ed = { userId: "u2", state: "renamed", fingerprint: "FFFF GGGG HHHH JJJJ KKKK", compared: { name: "Bob Before", email: "bob@acme.test" } };
    replies.team_identity_key_statuses = { value: [ed] };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    expect(invoke).toHaveBeenCalledWith("team_identity_key_statuses", {
      people: [{ userId: "u1", name: "Olivia Owner", email: "owner@acme.test" }, { userId: "u2", name: "Ed Editor", email: "ed@acme.test" }],
    });
    expect(screen.getByText("Name or email changed")).toBeInTheDocument();
    expect(screen.getByTestId("compared-before")).toHaveTextContent("You compared this number with Bob Before (bob@acme.test)");
    fireEvent.click(screen.getByRole("button", { name: "Compare again" }));
    expect(screen.getByText("Trust Ed Editor's key?")).toBeInTheDocument();
    expect(screen.getAllByTestId("compared-before")).toHaveLength(2);
    expect(screen.getByText(/Ask Ed Editor \(ed@acme\.test\) to read/)).toBeInTheDocument();
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "It matches, trust it" })));
    expect(invoke).toHaveBeenCalledWith("team_identity_trust_key", { userId: "u2", name: "Ed Editor", email: "ed@acme.test", fingerprint: ed.fingerprint });
  });

  it("asks once to compare a trusted key that was saved without a name", async () => {
    replies.team_identity_key_statuses = { value: [{ userId: "u2", state: "renamed", fingerprint: "FFFF GGGG HHHH JJJJ KKKK", compared: null }] };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    expect(screen.queryByText("Name or email changed")).toBeNull();
    expect(screen.queryByTestId("compared-before")).toBeNull();
    expect(screen.getByRole("button", { name: "Compare again" })).toBeInTheDocument();
  });

  it("adds a teammate whose name changed only after their number was compared again", async () => {
    const nia = { id: "m3", user_id: "u3", role: "member", user_display_name: "Nia New", user_email: "nia@acme.test", joined_at: "" };
    replies.team_get_members = { value: [nia, { ...nia, id: "m4", user_id: "u4", user_display_name: null, user_email: "sam@acme.test" }] };
    replies.team_identity_key_statuses = { value: [{ userId: "u3", state: "renamed", fingerprint: "MMMM NNNN PPPP QQQQ RRRR", compared: { name: "Nia Before", email: "nia@acme.test" } }] };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add team member" }));
    const form = within(screen.getByTestId("add-member-form"));
    expect(form.getByRole("option", { name: "Nia New (nia@acme.test)" })).toBeInTheDocument();
    expect(form.getByRole("option", { name: "sam@acme.test" })).toBeInTheDocument();
    fireEvent.change(form.getByRole("combobox", { name: "Team member" }), { target: { value: "u3" } });
    expect(form.getByText("You compared this number with Nia Before (nia@acme.test)")).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Compare again" })).toBeInTheDocument();
    expect(form.getByRole("button", { name: "Add" })).toBeDisabled();
  });

  it("says that the members could not be read, not that there are none, and tries again", async () => {
    replies.team_vault_list_members = { reject: "offline" };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    const nav = within(dialog()).getByRole("navigation");
    for (const name of ["Permissions", "Members"]) {
      await act(async () => void fireEvent.click(within(nav).getByRole("button", { name })));
      expect(screen.getByText("Couldn't load the members")).toBeInTheDocument();
      expect(screen.queryByText("No members in this vault")).toBeNull();
    }
    replies.team_vault_list_members = { value: MEMBERS };
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Retry" })));
    expect(screen.getByText("Ed Editor")).toBeInTheDocument();
  });

  it("keeps the members on screen, and says so, when reading them again fails", async () => {
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    replies.team_vault_list_members = { reject: "offline" };
    await act(async () => void fireEvent.change(screen.getAllByRole("combobox")[0], { target: { value: "viewer" } }));
    expect(screen.getByText("Ed Editor")).toBeInTheDocument();
    expect(screen.getByText("Couldn't read the members again. This list may be out of date.")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load the members")).toBeNull();
  });

  it("keeps the page, with what was typed or asked there, while the members are read again", async () => {
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    fireEvent.click(screen.getByRole("button", { name: "Add team member" }));
    replies.team_vault_list_members = { hang: true };
    await act(async () => void fireEvent.change(screen.getAllByDisplayValue("Editor").slice(-1)[0], { target: { value: "viewer" } }));
    expect(screen.getByTestId("add-member-form")).toBeInTheDocument();
  });

  it("does not offer to rotate while the members cannot be read", async () => {
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    replies.team_vault_list_members = { reject: "offline" };
    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Rotate key" })));
    expect(screen.getByText("Couldn't read who is in this vault. Try again.")).toBeInTheDocument();
    expect(screen.queryByTestId("new-key-members")).toBeNull();
  });

  it("closes, instead of loading for ever, when no team vault is in front", async () => {
    useVaultStore.setState({ vaultType: "personal", teamVaultId: null });
    const onClose = vi.fn();
    await show(<VaultSettingsDialog onClose={onClose} />);
    expect(onClose).toHaveBeenCalled();
    expect(document.querySelector(".animate-spin")).toBeNull();
    expect(invoke).not.toHaveBeenCalledWith("team_vault_list_members", expect.anything());
  });

  it("shows each member's safety number, and adds a teammate only with the number that was shown", async () => {
    replies = {
      ...replies,
      team_get_members: { value: [{ id: "m3", user_id: "u3", role: "member", user_display_name: "Nia New", user_email: "nia@acme.test", joined_at: "" }] },
      team_identity_key_statuses: {
        value: [
          { userId: "u1", state: "trusted", fingerprint: "AAAA BBBB CCCC DDDD EEEE" },
          { userId: "u2", state: "changed", fingerprint: "FFFF GGGG HHHH JJJJ KKKK" },
          { userId: "u3", state: "new", fingerprint: "MMMM NNNN PPPP QQQQ RRRR" },
        ],
      },
      team_vault_waiting_admins: { value: [] },
    };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    expect(screen.getAllByTestId("safety-number").map((n) => n.textContent)).toEqual(["AAAA BBBB CCCC DDDD EEEE", "FFFF GGGG HHHH JJJJ KKKK"]);
    expect(screen.getByText("Key changed")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Trust new key" }));
    expect(screen.getByText("Trust Ed Editor's new key?")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "It matches, trust it" }));
    });
    expect(invoke).toHaveBeenCalledWith("team_identity_trust_key", { userId: "u2", name: "Ed Editor", email: "ed@acme.test", fingerprint: "FFFF GGGG HHHH JJJJ KKKK" });

    fireEvent.click(screen.getByRole("button", { name: "Add team member" }));
    expect(screen.getByRole("button", { name: "Add" })).toBeDisabled();
    fireEvent.change(screen.getByDisplayValue("Choose a team member"), { target: { value: "u3" } });
    expect(within(screen.getByTestId("add-member-key")).getByText("MMMM NNNN PPPP QQQQ RRRR")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Add" }));
    });
    expect(invoke).toHaveBeenCalledWith("team_vault_add_member", { teamVaultId: "tv1", userId: "u3", name: "Nia New", email: "nia@acme.test", role: "editor", fingerprint: "MMMM NNNN PPPP QQQQ RRRR" });
  });

  it("offers to trust a member's key that was not compared yet, but not beside Add, which compares it too", async () => {
    const statuses = [{ userId: "u1", state: "trusted", fingerprint: "AAAA BBBB CCCC DDDD EEEE" }, { userId: "u2", state: "new", fingerprint: "FFFF GGGG HHHH JJJJ KKKK" }, { userId: "u4", state: "new", fingerprint: "SSSS TTTT VVVV WWWW XXXX" }];
    replies = { ...replies, team_identity_key_statuses: { value: statuses }, team_vault_waiting_admins: { value: [{ user_id: "u4", name: "Alice Admin", email: "alice@acme.test" }] } };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    expect(screen.getByText("Not compared")).toBeInTheDocument();
    expect(screen.queryByText("Key changed")).toBeNull();
    expect(within(screen.getByTestId("waiting-admins")).queryByRole("button", { name: "Trust key" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Trust key" }));
    expect(screen.getByText("Trust Ed Editor's key?")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "It matches, trust it" }));
    });
    expect(invoke).toHaveBeenCalledWith("team_identity_trust_key", { userId: "u2", name: "Ed Editor", email: "ed@acme.test", fingerprint: "FFFF GGGG HHHH JJJJ KKKK" });
  });

  it("lists team admins not in the vault, each added as admin by hand with their safety number", async () => {
    replies = {
      ...replies,
      team_identity_key_statuses: { value: [{ userId: "u4", state: "new", fingerprint: "SSSS TTTT VVVV WWWW XXXX" }] },
      team_vault_waiting_admins: { value: [{ user_id: "u4", name: "Alice Admin", email: "alice@acme.test" }] },
    };
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    const waiting = screen.getByTestId("waiting-admins");
    expect(within(waiting).getByText("Alice Admin")).toBeInTheDocument();
    expect(within(waiting).getByText("alice@acme.test")).toBeInTheDocument();
    expect(within(waiting).getByText("SSSS TTTT VVVV WWWW XXXX")).toBeInTheDocument();
    await act(async () => {
      fireEvent.click(within(waiting).getByRole("button", { name: "Add as admin" }));
    });
    expect(invoke).toHaveBeenCalledWith("team_vault_add_member", { teamVaultId: "tv1", userId: "u4", name: "Alice Admin", email: "alice@acme.test", role: "admin", fingerprint: "SSSS TTTT VVVV WWWW XXXX" });
  });

  it("hides Activity from non-admins and switches tabs from the nav", async () => {
    useTeamStore.setState({ myRole: "member" });
    await show(<VaultSettingsDialog onClose={vi.fn()} />);
    const nav = within(dialog()).getByRole("navigation");
    expect(within(nav).getAllByRole("button").map((b) => b.textContent)).toEqual(["Members", "Permissions"]);
    fireEvent.click(within(nav).getByRole("button", { name: "Permissions" }));
    expect(within(nav).getByRole("button", { name: "Permissions" })).toHaveAttribute("aria-current", "page");
    expect(screen.getByText("No folders yet")).toBeInTheDocument();
  });
});

describe("AuditLogViewer (standalone)", () => {
  it("keeps its title, team name, filters and Done; close button only, no Escape, no scrim", async () => {
    replies = { team_audit_log: { value: [] } };
    useTeamStore.setState({ team: TEAM });
    const onClose = vi.fn();
    await show(<AuditLogViewer teamVaultId="tv1" onClose={onClose} />);
    expect(title()).toBe("Audit log");
    expect(screen.getByText("Acme")).toBeInTheDocument();
    const groups = screen.getByRole("radiogroup", { name: "Event group" });
    expect(within(groups).getAllByRole("radio").map((r) => r.textContent)).toEqual(["All", "Entries", "Folders", "Members", "Vault", "Permissions"]);
    expect(within(groups).getByRole("radio", { name: "All" })).toHaveAttribute("aria-checked", "true");
    expect(screen.queryByRole("checkbox")).toBeNull();
    expect(screen.getByRole("button", { name: "Event types" })).toBeInTheDocument();
    expect(screen.getByText("No activity")).toBeInTheDocument();
    expect(screen.getByText("Audit logs are kept for 2 years.")).toBeInTheDocument();
    expect(footer()).toEqual(["Done"]);
    expectCloseBehavior(onClose, { escape: false, scrim: false, button: true });
  });

  it("says the log could not be loaded, not that there is no activity, and tries again", async () => {
    replies = { team_audit_log: { reject: "Failed to read the audit log: offline" } };
    useTeamStore.setState({ team: TEAM });
    await show(<AuditLogViewer teamVaultId="tv1" onClose={vi.fn()} />);
    expect(screen.queryByText("No activity")).toBeNull();
    expect(screen.getByText("Couldn't load the audit log")).toBeInTheDocument();
    replies = { team_audit_log: { value: [] } };
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    });
    expect(screen.getByText("No activity")).toBeInTheDocument();
  });

  const event = (id: string, name: string) => ({ id, action: "entry_update", actor_display_name: "Ana", actor_email: "ana@acme.test", target_name: name, target_type: "entry", created_at: new Date().toISOString() });
  const page = (from: number, count: number) => Array.from({ length: count }, (_, i) => event(`a${from + i}`, `item ${from + i}`));

  it.each([
    ["is empty", { value: [] }, "No activity"],
    ["cannot be read", { reject: "offline" }, "Couldn't load the audit log"],
  ])("shows nothing of one vault when the log of the next one %s", async (_how, reply, message) => {
    replies = { team_audit_log: { value: [event("a1", "db-01")] } };
    useTeamStore.setState({ team: TEAM });
    const { unmount } = await show(<AuditLogViewer teamVaultId="tv1" onClose={vi.fn()} />);
    expect(screen.getByText("db-01")).toBeInTheDocument();
    unmount();
    replies = { team_audit_log: reply };
    await show(<AuditLogViewer teamVaultId="tv2" onClose={vi.fn()} />);
    expect(screen.queryByText("db-01")).toBeNull();
    expect(screen.getByText(message)).toBeInTheDocument();
  });

  it("does not show the answer for a vault that is no longer in front", async () => {
    let answer!: (rows: unknown[]) => void;
    replies = {};
    invoke.mockImplementationOnce(() => new Promise((resolve) => { answer = resolve; }));
    useTeamStore.setState({ team: TEAM });
    const { rerender } = await show(<AuditLogViewer teamVaultId="tv1" onClose={vi.fn()} />);
    replies = { team_audit_log: { value: [event("b1", "web-01")] } };
    await act(async () => rerender(<AuditLogViewer teamVaultId="tv2" onClose={vi.fn()} />));
    await act(async () => answer([event("a1", "db-01")]));
    expect(screen.getByText("web-01")).toBeInTheDocument();
    expect(screen.queryByText("db-01")).toBeNull();
  });

  it("asks for the same page again after a failed Load more", async () => {
    replies = { team_audit_log: { value: page(0, 50) } };
    useTeamStore.setState({ team: TEAM });
    await show(<AuditLogViewer teamVaultId="tv1" onClose={vi.fn()} />);
    const more = () => act(async () => void fireEvent.click(screen.getByRole("button", { name: "Load more" })));
    replies = { team_audit_log: { reject: "offline" } };
    await more();
    expect(screen.getByText("Couldn't load more. Try again.")).toBeInTheDocument();
    expect(screen.getByText("50 events")).toBeInTheDocument();
    replies = { team_audit_log: { value: page(50, 10) } };
    await more();
    expect(invoke).toHaveBeenLastCalledWith("team_audit_log", expect.objectContaining({ offset: 50 }));
    expect(screen.getByText("60 events")).toBeInTheDocument();
    expect(screen.queryByText("Couldn't load more. Try again.")).toBeNull();
    expect(screen.queryByRole("button", { name: "Load more" })).toBeNull();
  });

  it("asks for one group's actions, and the Event types menu takes single types out of it", async () => {
    replies = { team_audit_log: { value: [] } };
    useTeamStore.setState({ team: TEAM });
    await show(<AuditLogViewer teamVaultId="tv1" onClose={vi.fn()} />);
    expect(invoke).toHaveBeenLastCalledWith("team_audit_log", expect.objectContaining({ actions: undefined }));

    await act(async () => {
      fireEvent.click(screen.getByRole("radio", { name: "Folders" }));
    });
    expect(invoke).toHaveBeenLastCalledWith("team_audit_log", expect.objectContaining({ actions: ["folder_create", "folder_update", "folder_delete"] }));

    fireEvent.click(screen.getByRole("button", { name: "Event types" }));
    const menu = screen.getByRole("menu", { name: "Event types" });
    expect(within(menu).getAllByRole("menuitemcheckbox").map((i) => i.textContent)).toEqual(["Created folder", "Updated folder", "Deleted folder"]);
    await act(async () => {
      fireEvent.click(within(menu).getByRole("menuitemcheckbox", { name: "Updated folder" }));
    });
    expect(within(menu).getByRole("menuitemcheckbox", { name: "Updated folder" })).toHaveAttribute("aria-checked", "false");
    expect(invoke).toHaveBeenLastCalledWith("team_audit_log", expect.objectContaining({ actions: ["folder_create", "folder_delete"] }));
    expect(screen.getByText("2 of 3")).toBeInTheDocument();
  });

  it("names the target's type only when the action does not already say it", async () => {
    replies = {
      team_audit_log: {
        value: [
          { id: "a1", action: "vault_access", actor_display_name: "Ana", actor_email: "ana@acme.test", target_name: null, target_type: "vault", created_at: new Date().toISOString() },
          { id: "a2", action: "password_changed", actor_display_name: "Ana", actor_email: "ana@acme.test", target_name: "db-01", target_type: "entry", created_at: new Date().toISOString() },
        ],
      },
    };
    useTeamStore.setState({ team: TEAM });
    await show(<AuditLogViewer teamVaultId="tv1" onClose={vi.fn()} />);
    expect(screen.getByText("accessed vault").parentElement?.textContent).toBe("Anaaccessed vault");
    expect(screen.getByText("password changed").parentElement?.textContent).toBe("Anapassword changeddb-01entry");
  });
});

describe("CredentialPicker", () => {
  it("keeps its search, None row and options on the sync layer; Escape, the scrim and the close button close it", async () => {
    useVaultStore.setState({ credentials: CREDENTIALS });
    const onClose = vi.fn();
    const onSelect = vi.fn();
    await show(<CredentialPicker selectedId="c1" onSelect={onSelect} onClose={onClose} />);
    expect(title()).toBe("Choose a credential");
    expect(dialog().parentElement).toHaveAttribute("data-cv-layer", "sync");
    expect(screen.getByPlaceholderText("Search credentials")).toHaveFocus();
    const rows = within(dialog())
      .getAllByRole("button")
      .filter((b) => b.getAttribute("aria-label") !== "Close");
    expect(rows.map((b) => b.textContent)).toEqual(["None, use the entry's own login", "Domain AdminadministratorACMEprod", "Deploy KeySSH keydeploy"]);
    expect(rows[1]).toHaveAttribute("data-selected");
    expectCloseBehavior(onClose, { escape: true, scrim: true, button: true });
    fireEvent.click(rows[2]);
    expect(onSelect).toHaveBeenCalledWith("c2");
  });
});

describe("PasswordHistoryDialog", () => {
  it("lists changes with their actions and keeps the plans link before Done; close button only, no Escape, no scrim", async () => {
    replies = {
      password_history_list: { value: [{ id: "h1", entry_id: "e1", username: "admin", has_password: true, changed_at: "2026-01-01T10:00:00Z", changed_by: "owner@acme.test" }] },
      vault_get_type: { value: "personal" },
    };
    const onClose = vi.fn();
    await show(<PasswordHistoryDialog entryId="e1" entryName="Domain Admin" onClose={onClose} />);
    expect(title()).toBe("Password history");
    expect(screen.getByText("Domain Admin")).toBeInTheDocument();
    expect(screen.getByText("Changed by owner@acme.test")).toBeInTheDocument();
    for (const name of ["Copy password", "Restore this password", "Delete history entry"]) {
      expect(screen.getByRole("button", { name })).toBeInTheDocument();
    }
    expect(screen.queryByRole("button", { name: "Show password" })).toBeNull();
    expect(screen.getByText(/Free plan shows 3 most recent changes\./)).toBeInTheDocument();
    expect(footer()).toEqual(["See plans", "Done"]);
    expectCloseBehavior(onClose, { escape: false, scrim: false, button: true });
  });
});
