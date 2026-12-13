import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn(async (_channel: string, _args?: unknown): Promise<unknown> => undefined));
vi.mock("../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ info: vi.fn(), error: vi.fn(), success: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));
const signOut = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../../../stores/authStore", () => ({ useAuthStore: Object.assign(() => ({}), { getState: () => ({ signOut }) }) }));

import MenuDialogs from "../MenuDialogs";
import { useMenuDialogStore } from "../../../stores/menuDialogStore";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";

const session = (id: string, openedBy: OpenSession["openedBy"]): OpenSession => ({ sessionId: id, name: id, connectionType: "ssh", vault: null, entryId: null, openedBy, takenOver: false });

beforeEach(() => {
  invoke.mockReset();
  toast.info.mockReset();
  toast.error.mockReset();
  signOut.mockClear();
  useMenuDialogStore.setState({ open: null });
  useOpenSessionsStore.setState({ sessions: [] });
});

const show = (dialog: "sign_out" | "close_my_sessions" | "keyboard_shortcuts") => act(() => useMenuDialogStore.getState().show(dialog));

describe("File > Sign Out", () => {
  it("asks the footer's question and signs out only on the answer", async () => {
    render(<MenuDialogs />);
    show("sign_out");
    expect(await screen.findByText("Sign out of Conduit?")).toBeInTheDocument();
    expect(signOut).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(signOut).toHaveBeenCalledTimes(1);
    expect(useMenuDialogStore.getState().open).toBeNull();
  });

  it("stays signed in on Stay signed in", async () => {
    render(<MenuDialogs />);
    show("sign_out");
    fireEvent.click(await screen.findByRole("button", { name: "Stay signed in" }));
    expect(signOut).not.toHaveBeenCalled();
    expect(useMenuDialogStore.getState().open).toBeNull();
  });
});

describe("Tools > Close My Sessions", () => {
  beforeEach(() => {
    useOpenSessionsStore.setState({
      sessions: [session("a", { kind: "manual" }), session("b", { kind: "manual" }), session("c", { kind: "chat", chatId: "c-1", name: "Patch" })],
    });
  });

  it("says how many are the user's own and that chats' and agents' sessions stay", async () => {
    render(<MenuDialogs />);
    show("close_my_sessions");
    expect(await screen.findByText("Close 2 sessions?")).toBeInTheDocument();
    expect(screen.getByText(/Sessions that chats and external agents opened stay open/)).toBeInTheDocument();
  });

  it("closes them only after the user says so, then tells how many closed", async () => {
    invoke.mockResolvedValue({ closed: 2 });
    render(<MenuDialogs />);
    show("close_my_sessions");
    await screen.findByText("Close 2 sessions?");
    expect(invoke).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "Close sessions" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("sessions_close_mine"));
    await waitFor(() => expect(toast.info).toHaveBeenCalledWith("2 sessions closed"));
  });

  it("keeps them open on Keep them open", async () => {
    render(<MenuDialogs />);
    show("close_my_sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Keep them open" }));
    expect(invoke).not.toHaveBeenCalled();
  });

  it("reports a failure", async () => {
    invoke.mockRejectedValue(new Error("No luck"));
    render(<MenuDialogs />);
    show("close_my_sessions");
    fireEvent.click(await screen.findByRole("button", { name: "Close sessions" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not close your sessions", "No luck"));
  });
});

describe("Help > Keyboard Shortcuts", () => {
  it("lists the shortcuts in groups and closes", async () => {
    render(<MenuDialogs />);
    show("keyboard_shortcuts");
    const dialog = await screen.findByRole("dialog");
    expect(dialog.textContent).toContain("New chat");
    expect(dialog.textContent).toContain("Quick Connect");
    expect(dialog.textContent).toContain("Next chat");
    fireEvent.click(screen.getByRole("button", { name: "Close" }));
    expect(useMenuDialogStore.getState().open).toBeNull();
  });
});
