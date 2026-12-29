import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen } from "@testing-library/react";
import StartUnlockDialog from "../StartUnlockDialog";
import { useVaultStore } from "../../../stores/vaultStore";
import { useStartUnlockStore, type StartUnlockVault } from "../../../stores/startUnlockStore";

vi.mock("../../common/Toast", () => ({ toast: { success: vi.fn(), error: vi.fn(), info: vi.fn() } }));

const HOME: StartUnlockVault = { vaultId: "lin-home", name: "Home", path: "/v/Home.conduit", touchId: true, open: false };
const WORK: StartUnlockVault = { vaultId: "lin-work", name: "Work", path: "/v/Work.conduit", touchId: true, open: false };
const OLD: StartUnlockVault = { vaultId: "lin-old", name: "Old servers", path: "/v/Old servers.conduit", touchId: false, open: false };

let vaults: StartUnlockVault[];
let calls: [string, unknown][];
let invoke: ReturnType<typeof vi.fn<(channel: string, args?: unknown) => Promise<unknown>>>;

function opened(ids: readonly string[]) {
  vaults = vaults.map((v) => (ids.includes(v.vaultId) ? { ...v, open: true } : v));
}

beforeEach(() => {
  vaults = [HOME, WORK, OLD];
  calls = [];
  invoke = vi.fn(async (channel: string, args?: unknown) => {
    calls.push([channel, args]);
    if (channel === "start_unlock_touch_id") {
      opened(["lin-home", "lin-work"]);
      return { results: [{ vaultId: "lin-home", opened: true, error: null }, { vaultId: "lin-work", opened: true, error: null }], vaults };
    }
    if (channel === "start_unlock_password") {
      const { vaultId, password } = args as { vaultId: string; password: string };
      if (password !== "old-pw") return { results: [{ vaultId, opened: false, error: "Invalid master password" }], vaults };
      opened([vaultId]);
      return { results: [{ vaultId, opened: true, error: null }], vaults };
    }
    if (channel === "open_vaults_list") return { vaults: [], activeId: null };
    return undefined;
  });
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useStartUnlockStore.setState({ vaults: [HOME, WORK, OLD], errors: {}, busy: false });
});

const dialog = () => document.querySelector("[data-cv-start-unlock]");
const row = (name: string) => document.querySelector(`[data-cv-start-unlock-vault="${name}"]`) as HTMLElement | null;
const click = async (name: string) => {
  await act(async () => {
    fireEvent.click(screen.getByRole("button", { name }));
  });
};

describe("the start unlock prompt", () => {
  it("lists every trusted vault and how it unlocks", () => {
    render(<StartUnlockDialog />);
    expect(screen.getByText("Unlock your trusted vaults")).toBeTruthy();
    expect(row("Home")!.textContent).toContain("Touch ID");
    expect(row("Work")!.textContent).toContain("Touch ID");
    expect(row("Old servers")!.textContent).toContain("Password");
    expect(dialog()!.textContent).toContain("If you skip, chats that need a skipped vault wait until you unlock it");
    expect(dialog()!.textContent).not.toContain("—");
  });

  it("shows nothing while there is nothing to ask", () => {
    useStartUnlockStore.setState({ vaults: null });
    render(<StartUnlockDialog />);
    expect(dialog()).toBeNull();
  });

  it("one Touch ID opens every vault that has it; the rest still ask for their password", async () => {
    render(<StartUnlockDialog />);
    await click("Unlock with Touch ID");
    expect(calls.filter(([c]) => c === "start_unlock_touch_id")).toHaveLength(1);
    expect(row("Home")!.textContent).toContain("Open");
    expect(row("Work")!.textContent).toContain("Open");
    expect(row("Old servers")!.textContent).toContain("Password");
    expect(screen.queryByRole("button", { name: "Unlock with Touch ID" })).toBeNull();
    expect(dialog()).not.toBeNull();
  });

  describe("which vault comes to front", () => {
    const report = (activeId: string | null) => ({
      vaults: [
        { id: "lin-work", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Work.conduit" },
        { id: "lin-home", kind: "personal", name: null, teamId: null, lockReason: null, path: "/v/Home.conduit" },
      ],
      activeId,
    });
    const activations = () => calls.filter(([c]) => c === "open_vaults_activate").map(([, a]) => a);

    function reportOpenVaults(reportedActive: string | null) {
      const inner = invoke.getMockImplementation()!;
      invoke.mockImplementation(async (channel, args) => {
        if (channel === "open_vaults_list") return report(reportedActive);
        if (channel === "open_vaults_activate") {
          calls.push([channel, args]);
          return report((args as { vaultId: string }).vaultId);
        }
        return inner(channel, args);
      });
    }

    beforeEach(() => useVaultStore.setState({ openVaults: [], activeVaultId: null }));

    it("with nothing in front yet, the first vault it opened comes to front", async () => {
      reportOpenVaults(null);
      render(<StartUnlockDialog />);
      await click("Unlock with Touch ID");
      expect(activations()).toEqual([{ vaultId: "lin-home" }]);
      expect(useVaultStore.getState().activeVaultId).toBe("lin-home");
    });

    it("a vault already unlocked stays in front: the vaults opened after it do not take it over", async () => {
      reportOpenVaults("lin-work");
      render(<StartUnlockDialog />);
      await click("Unlock with Touch ID");
      expect(activations()).toEqual([]);
      expect(useVaultStore.getState().activeVaultId).toBe("lin-work");
    });
  });

  it("a password opens its vault; a wrong one says so; once all are open the prompt closes", async () => {
    render(<StartUnlockDialog />);
    await click("Unlock with Touch ID");
    fireEvent.change(screen.getByLabelText("Master password for Old servers"), { target: { value: "nope" } });
    await click("Unlock Old servers");
    expect(row("Old servers")!.textContent).toContain("Invalid master password");
    expect(screen.getByLabelText("Master password for Old servers")).toHaveFocus();
    fireEvent.change(screen.getByLabelText("Master password for Old servers"), { target: { value: "old-pw" } });
    await click("Unlock Old servers");
    expect(calls).toContainEqual(["start_unlock_password", { vaultId: "lin-old", password: "old-pw" }]);
    expect(calls.map(([c]) => c)).toContain("start_unlock_end");
    expect(dialog()).toBeNull();
  });

  it("Not now ends the prompt and opens nothing", async () => {
    render(<StartUnlockDialog />);
    await click("Not now");
    expect(calls.map(([c]) => c)).toEqual(["start_unlock_end"]);
    expect(dialog()).toBeNull();
  });

  it("with no vault set up for Touch ID there is no Touch ID button", () => {
    useStartUnlockStore.setState({ vaults: [OLD] });
    render(<StartUnlockDialog />);
    expect(screen.queryByRole("button", { name: "Unlock with Touch ID" })).toBeNull();
  });
});

describe("the start unlock prompt on Windows", () => {
  beforeEach(() => {
    window.electron = { ...window.electron, platform: "win32" };
  });

  it("one Windows Hello prompt opens every vault that has it; the rest still ask for their password", async () => {
    render(<StartUnlockDialog />);
    expect(row("Home")!.textContent).toContain("Windows Hello");
    expect(dialog()!.textContent).not.toContain("Touch ID");
    await click("Unlock with Windows Hello");
    expect(calls.filter(([c]) => c === "start_unlock_touch_id")).toHaveLength(1);
    expect(row("Home")!.textContent).toContain("Open");
    expect(row("Work")!.textContent).toContain("Open");
    expect(screen.getByLabelText("Master password for Old servers")).toBeTruthy();
  });

  it("when Windows Hello cannot be used, each vault set up for it asks for its password", async () => {
    const reason = "Set up Windows Hello in Windows Settings first.";
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "start_unlock_touch_id") {
        return { results: [{ vaultId: "lin-home", opened: false, error: reason }, { vaultId: "lin-work", opened: false, error: reason }], vaults };
      }
      return undefined;
    });
    render(<StartUnlockDialog />);
    await click("Unlock with Windows Hello");
    expect(screen.getByLabelText("Master password for Home")).toBeTruthy();
    expect(screen.getByLabelText("Master password for Work")).toBeTruthy();
    expect(row("Home")!.textContent).toContain(reason);
  });

  it("names Windows Hello when the prompt fails without a reason", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "start_unlock_touch_id") throw new Error("");
      return undefined;
    });
    render(<StartUnlockDialog />);
    await click("Unlock with Windows Hello");
    expect(dialog()!.textContent).toContain("Windows Hello didn't work. Type the passwords instead.");
  });
});

describe("the start unlock prompt when the rows change", () => {
  it("keeps a typed password with its own vault", () => {
    const SPARE: StartUnlockVault = { ...OLD, vaultId: "lin-spare", name: "Spare", path: "/v/Spare.conduit" };
    useStartUnlockStore.setState({ vaults: [OLD, SPARE] });
    render(<StartUnlockDialog />);
    fireEvent.change(screen.getByLabelText("Master password for Old servers"), { target: { value: "fake-typed-master" } });

    act(() => useStartUnlockStore.setState({ vaults: [SPARE] }));

    expect((screen.getByLabelText("Master password for Spare") as HTMLInputElement).value).toBe("");
    expect(screen.queryByDisplayValue("fake-typed-master")).toBeNull();
  });
});
