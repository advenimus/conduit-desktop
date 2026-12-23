import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import RemotesTab from "../RemotesTab";
import { useAiStore, type AiTierCapabilities } from "../../../../stores/aiStore";
import type { PairingView } from "../../../../lib/pairing";

const invoke = vi.fn();
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
const listeners = new Map<string, (e: { payload: unknown }) => void>();
vi.mock("../../../../lib/electron", () => ({
  invoke: (...args: unknown[]) => invoke(...args),
  listenSync: (event: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(event, handler);
    return () => {
      if (listeners.get(event) === handler) listeners.delete(event);
    };
  },
}));
vi.mock("../../../common/Toast", () => ({ toast }));
vi.mock("../../../../stores/authStore", () => ({
  useAuthStore: (pick: (s: { user: { email: string } }) => unknown) => pick({ user: { email: "sam@example.test" } }),
}));

const QR = '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 10 10"><path d="M0 0h1v1H0z"/></svg>';

function send(view: PairingView) {
  act(() => listeners.get("pairing:changed")!({ payload: view }));
}

const NOW = Date.now();
const HOUR = 60 * 60_000;
const DAY = 24 * HOUR;
const PAIRED = Date.parse("2026-11-12T12:00:00.000Z");
const remote = (id: string, extra: Record<string, unknown> = {}) => ({
  id,
  hostId: "h-here",
  hostName: "Studio Mac",
  remoteName: `Phone ${id}`,
  pairedAt: PAIRED,
  lastUsedAt: null,
  thisHost: true,
  ...extra,
});
let listed: unknown[] = [];

beforeEach(() => {
  invoke.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  listeners.clear();
  listed = [];
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "pairing_start") return { phase: "showing", qrSvg: QR, expiresAt: Date.now() + 272_000 };
    if (cmd === "remotes_list") return { remotes: listed };
    if (cmd === "remotes_remove") return undefined;
    return { phase: "idle" };
  });
});

const CAPS: AiTierCapabilities = {
  cli_agents_enabled: true,
  mcp_enabled: true,
  cloud_sync_enabled: false,
  shared_vaults: false,
  tier_name: "free",
  tier_display_name: "Free",
  is_team_member: false,
};

describe("Settings, Paired phones: the plan", () => {
  it("marks the tab Pro and Team, disables Pair your phone and says why in plain words on a Free plan", () => {
    useAiStore.setState({ tierCapabilities: { ...CAPS, pairing_enabled: false } });
    render(<RemotesTab />);
    expect(document.querySelector("[data-cv-plan-badge]")?.textContent).toBe("Pro and Team");
    expect((screen.getByRole("button", { name: "Pair your phone" }) as HTMLButtonElement).disabled).toBe(true);
    expect(screen.getByText("Pairing a phone is part of Pro and Team.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: /upgrade|trial|buy/i })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "See plans" }));
    expect(invoke).toHaveBeenCalledWith("auth_open_pricing");
    useAiStore.setState({ tierCapabilities: null });
  });

  it("shows no plan note and an enabled button when the plan includes pairing", () => {
    useAiStore.setState({ tierCapabilities: { ...CAPS, pairing_enabled: true } });
    render(<RemotesTab />);
    expect(document.querySelector("[data-cv-plan-badge]")).toBeNull();
    expect((screen.getByRole("button", { name: "Pair your phone" }) as HTMLButtonElement).disabled).toBe(false);
    expect(screen.queryByText(/part of Pro and Team/)).toBeNull();
    expect(screen.queryByRole("button", { name: "See plans" })).toBeNull();
    useAiStore.setState({ tierCapabilities: null });
  });

  it("tells the user where to scan in the phone app", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    expect(await screen.findByText("On your phone, open Conduit, go to Settings, Paired hosts, and scan this.")).toBeTruthy();
  });
});

describe("Settings, Paired phones", () => {
  it("explains what a remote is and offers to pair one", () => {
    render(<RemotesTab />);
    expect(screen.getByText("A paired phone can read and answer this computer's chats.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pair your phone" })).toBeTruthy();
  });

  it("shows the QR code as a picture with the account and the time left, and cancels when closed", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    const img = (await screen.findByRole("img", { name: "Pairing code to scan with Conduit on your phone" })) as HTMLImageElement;
    expect(img.src.startsWith("data:image/svg+xml,")).toBe(true);
    expect(screen.getByText(/Signed in as sam@example\.test\. The code expires in 4:3\d\./)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(invoke).toHaveBeenCalledWith("pairing_cancel");
  });

  it("asks to check the code, and sends the user's answer", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    await screen.findByRole("img");
    send({ phase: "comparing", code: "418 207", remoteName: "Sam's iPhone", hostConfirmed: false });
    expect(screen.getByText("418 207")).toBeTruthy();
    expect(screen.getByText("Does Sam's iPhone show the same code? If not, choose They differ: someone may be in between.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Codes match" }));
    expect(invoke).toHaveBeenCalledWith("pairing_confirm", { match: true });
    send({ phase: "comparing", code: "418 207", remoteName: "Sam's iPhone", hostConfirmed: true });
    expect(screen.getByText("Waiting for your phone to confirm the code too.")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Codes match" })).toBeNull();
  });

  it("stops when the codes differ", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    await screen.findByRole("img");
    send({ phase: "comparing", code: "418 207", remoteName: null, hostConfirmed: false });
    expect(screen.getByText("Does your phone show the same code? If not, choose They differ: someone may be in between.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "They differ" }));
    expect(invoke).toHaveBeenCalledWith("pairing_confirm", { match: false });
  });

  it("says when the phone is paired, and closing then cancels nothing", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    await screen.findByRole("img");
    send({ phase: "paired", remoteName: "Sam's iPhone" });
    expect(screen.getByText("Sam's iPhone is paired")).toBeTruthy();
    expect(screen.getByText(/never sees passwords and cannot take over a session/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Done" }));
    expect(invoke).not.toHaveBeenCalledWith("pairing_cancel");
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("shows why pairing stopped and lets the user start again", async () => {
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    await screen.findByRole("img");
    send({ phase: "failed", reason: "expired", message: "The code expired. Start again for a new one." });
    expect(screen.getByText("The code expired. Start again for a new one.")).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Start again" }));
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "pairing_start")).toHaveLength(2);
  });

  it("shows a refusal at the start, such as no safe key store", async () => {
    invoke.mockImplementation(async () => ({ phase: "failed", reason: "key-store", message: "This computer's key store can't keep pairing keys safe, so Conduit can't pair a phone here." }));
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    expect(await screen.findByText(/key store can't keep pairing keys safe/)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start again" })).toBeNull();
  });

  it.each([
    ["plan", "Pairing a phone is part of Pro and Team."],
    ["signed-out", "Sign in to pair a phone."],
    ["key-store", "This computer's key store can't keep pairing keys safe, so Conduit can't pair a phone here."],
  ])("offers no Start again when starting again cannot help (%s)", async (reason, message) => {
    invoke.mockImplementation(async () => ({ phase: "failed", reason, message }));
    render(<RemotesTab />);
    fireEvent.click(screen.getByRole("button", { name: "Pair your phone" }));
    expect(await screen.findByText(message)).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Start again" })).toBeNull();
    fireEvent.click(screen.getByText("Done", { selector: "button" }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "pairing_start")).toHaveLength(1);
  });
});

describe("Settings, Paired phones: the paired phones", () => {
  it("lists each phone paired to this computer with when it was paired and last used", async () => {
    listed = [
      remote("a", { lastUsedAt: NOW - 20 * 60_000 }),
      remote("b", { lastUsedAt: NOW - 5 * HOUR }),
      remote("c", { lastUsedAt: NOW - 3 * DAY }),
      remote("d", { lastUsedAt: Date.parse("2026-10-02T12:00:00.000Z") }),
      remote("e", { remoteName: null }),
    ];
    render(<RemotesTab />);
    const rows = await screen.findAllByTestId("remote-row");
    expect(rows.map((r) => r.textContent)).toEqual([
      "Phone aPaired Nov 12, 2026. Last used within the hour.Remove",
      "Phone bPaired Nov 12, 2026. Last used 5 hours ago.Remove",
      "Phone cPaired Nov 12, 2026. Last used 3 days ago.Remove",
      "Phone dPaired Nov 12, 2026. Last used Oct 2, 2026.Remove",
      "A phonePaired Nov 12, 2026. Not used yet.Remove",
    ]);
    expect(screen.getByRole("button", { name: "Pair another phone" })).toBeTruthy();
    expect(screen.queryByText("None yet")).toBeNull();
  });

  it("lists phones paired to the account's other computers apart, naming the computer", async () => {
    listed = [remote("a"), remote("z", { hostId: "h-there", hostName: "Work Laptop", thisHost: false, lastUsedAt: NOW - 2 * DAY })];
    render(<RemotesTab />);
    const elsewhere = await screen.findByRole("region", { name: "On your other computers" });
    expect(within(elsewhere).getByText("Phone z")).toBeTruthy();
    expect(within(elsewhere).getByText("On Work Laptop. Paired Nov 12, 2026. Last used 2 days ago.")).toBeTruthy();
    expect(within(screen.getByRole("region", { name: "On this computer" })).getByText("Phone a")).toBeTruthy();
  });

  it("offers to pair when no phone is paired to this computer", async () => {
    listed = [remote("z", { thisHost: false, hostName: "Work Laptop" })];
    render(<RemotesTab />);
    await screen.findByText("Phone z");
    const pair = screen.getByRole("button", { name: "Pair your phone" });
    const row = screen.getByText("None yet").closest(".border-b")!;
    expect(row.textContent).toBe("On this computerNone yetPair your phone");
    expect(row.contains(pair)).toBe(true);
    expect(row.querySelector("svg")).toBeNull();
    expect(row.className).not.toContain("text-center");
  });

  it("removes a phone once confirmed, says so, and lists again", async () => {
    listed = [remote("a")];
    render(<RemotesTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    expect(screen.getByText("Remove Phone a?")).toBeTruthy();
    expect(screen.getByText(/loses access at once: it can no longer see or answer the chats of Studio Mac/)).toBeTruthy();
    listed = [];
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    await vi.waitFor(() => expect(toast.success).toHaveBeenCalledWith("Phone a removed"));
    expect(invoke).toHaveBeenCalledWith("remotes_remove", { id: "a" });
    await vi.waitFor(() => expect(screen.queryByText("Phone a")).toBeNull());
  });

  it("removes nothing when the user cancels, and says why a removal failed", async () => {
    listed = [remote("a")];
    render(<RemotesTab />);
    fireEvent.click(await screen.findByRole("button", { name: "Remove" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(invoke).not.toHaveBeenCalledWith("remotes_remove", expect.anything());
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "remotes_list") return { remotes: listed };
      if (cmd === "remotes_remove") throw new Error("Couldn't remove the phone. Check your connection and try again.");
      return { phase: "idle" };
    });
    fireEvent.click(screen.getByRole("button", { name: "Remove" }));
    fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Remove" }));
    await vi.waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't remove Phone a", "Couldn't remove the phone. Check your connection and try again."));
    expect(screen.getByText("Phone a")).toBeTruthy();
  });

  it("lists again when the main process says the paired phones changed", async () => {
    listed = [remote("a")];
    render(<RemotesTab />);
    await screen.findByText("Phone a");
    listed = [];
    act(() => listeners.get("remotes:changed")!({ payload: undefined }));
    await vi.waitFor(() => expect(screen.queryByText("Phone a")).toBeNull());
  });

  it("says when the list cannot be loaded", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "remotes_list") throw new Error("Couldn't load your paired phones. Check your connection and try again.");
      return { phase: "idle" };
    });
    render(<RemotesTab />);
    expect(await screen.findByText("Couldn't load your paired phones. Check your connection and try again.")).toBeTruthy();
    expect(screen.getByRole("button", { name: "Pair your phone" })).toBeTruthy();
  });
});

describe("Pair your phone in development, where React runs every effect twice", () => {
  it("asks the host for one code, not two: a second start would replace the QR code a phone is scanning", async () => {
    const { StrictMode } = await import("react");
    const { default: PairRemoteDialog } = await import("../PairRemoteDialog");
    render(
      <StrictMode>
        <PairRemoteDialog onClose={() => {}} />
      </StrictMode>,
    );
    await screen.findByRole("img");
    expect(invoke.mock.calls.filter(([cmd]) => cmd === "pairing_start")).toHaveLength(1);
  });
});
