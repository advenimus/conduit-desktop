/** "Allow Full auto": off until the user reads the warning, ticks the box and confirms; turning it off needs no question. */
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import FullAutoSetting from "../FullAutoSetting";
import { useSettingsStore } from "../../../../stores/settingsStore";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../../lib/electron", () => ({ invoke }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn(), warning: vi.fn() }));
vi.mock("../../../common/Toast", () => ({ toast }));

let allowed = false;
let fails: string | null = null;
let note: { title: string; message: string } | null = null;

const asked = () => invoke.mock.calls.filter(([channel]) => channel === "full_auto_allow_set").map(([, args]) => args);
const toggle = () => screen.getByRole("switch", { name: "Allow Full auto" });
const confirm = () => screen.getByRole("button", { name: "Allow Full auto" });
const box = () => screen.getByRole("checkbox", { name: "I understand that agents can change things without asking me" });

beforeEach(async () => {
  allowed = false;
  fails = null;
  note = null;
  toast.error.mockReset();
  toast.warning.mockReset();
  invoke.mockReset();
  invoke.mockImplementation(async (channel: string, args: { allowed: boolean }) => {
    if (channel === "settings_get") return { full_auto_allowed: allowed };
    if (channel !== "full_auto_allow_set") return undefined;
    if (fails) throw new Error(fails);
    allowed = args.allowed;
    return note;
  });
  await act(() => useSettingsStore.getState().refresh());
});

describe("Allow Full auto in Settings", () => {
  it("starts locked, and names itself as bypass permissions", () => {
    render(<FullAutoSetting />);
    expect(toggle()).toHaveAttribute("aria-checked", "false");
    expect(screen.getByText(/also called bypass permissions/i)).toBeInTheDocument();
  });

  it("shows the warning first, and allows it only once the box is ticked and the user confirms", async () => {
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    expect(asked()).toEqual([]);
    expect(toggle()).toHaveAttribute("aria-checked", "false");

    expect(confirm()).toBeDisabled();
    fireEvent.submit(confirm().closest("form")!);
    expect(asked()).toEqual([]);

    fireEvent.click(box());
    expect(asked()).toEqual([]);
    fireEvent.click(confirm());
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
    expect(toggle()).toHaveAttribute("aria-checked", "true");
    expect(asked()).toEqual([{ allowed: true }]);
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("says that it lasts until Conduit quits when Conduit cannot keep it, until the user closes it", async () => {
    note = { title: "Full auto is allowed until Conduit quits", message: "Conduit cannot keep this." };
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    fireEvent.click(box());
    fireEvent.click(confirm());
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("Full auto is allowed until Conduit quits", { message: "Conduit cannot keep this.", persistent: true }));
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toggle()).toHaveAttribute("aria-checked", "true");
  });

  it("says what the check cannot do", () => {
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    const warning = screen.getByRole("dialog").textContent ?? "";
    expect(warning).toContain("Risky commands, such as deleting files or restarting a server, still ask every time.");
    expect(warning).toContain("It cannot see inside a script file or a program's own code");
    expect(warning).toContain("an agent that hides a command on purpose can get past it");
    expect(warning).toContain("follows that agent's own permission settings, not Conduit's");
  });

  it("says how a mode is picked, for a chat and for the chats after it", () => {
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    expect(screen.getByRole("dialog").textContent).toContain("You pick it for a chat, and new chats then start in it until you pick another mode.");
  });

  it("stays locked when the user cancels, and asks for the tick again next time", () => {
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    fireEvent.click(box());
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(asked()).toEqual([]);
    fireEvent.click(toggle());
    expect(box()).not.toBeChecked();
    expect(confirm()).toBeDisabled();
  });

  it("locks again at once, with no question", async () => {
    allowed = true;
    await act(() => useSettingsStore.getState().refresh());
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    await waitFor(() => expect(toggle()).toHaveAttribute("aria-checked", "false"));
    expect(asked()).toEqual([{ allowed: false }]);
    expect(screen.queryByRole("dialog")).toBeNull();
    expect(toast.warning).not.toHaveBeenCalled();
  });

  it("says what is not in place yet when the lock could not be finished, until the user closes it", async () => {
    allowed = true;
    await act(() => useSettingsStore.getState().refresh());
    note = { title: "Full auto is locked until Conduit quits", message: "Conduit could not save this." };
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    await waitFor(() => expect(toast.warning).toHaveBeenCalledWith("Full auto is locked until Conduit quits", { message: "Conduit could not save this.", persistent: true }));
    expect(toggle()).toHaveAttribute("aria-checked", "false");
  });

  it("stays locked and says why when it could not be allowed", async () => {
    fails = "disk full";
    render(<FullAutoSetting />);
    fireEvent.click(toggle());
    fireEvent.click(box());
    fireEvent.click(confirm());
    expect(await screen.findByText("disk full")).toBeInTheDocument();
    expect(toggle()).toHaveAttribute("aria-checked", "false");
  });

  it("shows what Conduit holds, with an error, when locking could not be saved", async () => {
    allowed = true;
    await act(() => useSettingsStore.getState().refresh());
    render(<FullAutoSetting />);
    fails = "disk full";
    allowed = false;
    fireEvent.click(toggle());
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't save the Full auto setting", "disk full"));
    expect(toggle()).toHaveAttribute("aria-checked", "false");
  });
});
