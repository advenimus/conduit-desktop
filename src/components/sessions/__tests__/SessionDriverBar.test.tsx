/** The bar over a session's full tab says who is driving it, and offers Take over or Hand back. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SessionDriverBar from "../SessionDriverBar";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { toast } from "../../common/Toast";

vi.mock("../../common/Toast", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));

const AGENTS: OpenSession = {
  sessionId: "s-dc", name: "hd-dc01", connectionType: "rdp", vault: null, entryId: "e-2",
  openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: false,
};
const MANUAL: OpenSession = { ...AGENTS, sessionId: "s-nas", name: "nas-01", openedBy: { kind: "manual" } };

let answer: unknown = true;
const invoke = vi.fn(async (_channel: string, _args?: unknown) => answer);

beforeEach(() => {
  answer = true;
  invoke.mockClear();
  vi.mocked(toast.error).mockClear();
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useOpenSessionsStore.setState({ sessions: [AGENTS, MANUAL] });
});

const bar = () => document.querySelector<HTMLElement>("[data-cv-session-driver]");

describe("SessionDriverBar", () => {
  it("shows nothing on a manual session or one the record does not hold", () => {
    const { rerender } = render(<SessionDriverBar sessionId="s-nas" />);
    expect(bar()).toBeNull();
    rerender(<SessionDriverBar sessionId="s-unknown" />);
    expect(bar()).toBeNull();
  });

  it("says the agent is driving and the user only watches, and Take over asks the main process", async () => {
    render(<SessionDriverBar sessionId="s-dc" />);
    expect(bar()?.dataset.cvSessionDriver).toBe("agent");
    expect(bar()?.textContent).toContain("Claude Code (self-declared) is driving hd-dc01.");
    expect(bar()?.textContent).toContain("You can watch. Your keys and clicks do nothing until you take over.");

    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("session_take_over", { sessionId: "s-dc" }));
  });

  it("says the user has control after Take over, and Hand back asks the main process", async () => {
    useOpenSessionsStore.setState({ sessions: [{ ...AGENTS, takenOver: true }] });
    render(<SessionDriverBar sessionId="s-dc" />);
    expect(bar()?.dataset.cvSessionDriver).toBe("user");
    expect(bar()?.textContent).toContain("You have control of hd-dc01.");
    expect(bar()?.textContent).toContain("The agent waits on this session until you hand it back.");

    fireEvent.click(screen.getByRole("button", { name: "Hand back" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("session_hand_back", { sessionId: "s-dc" }));
  });

  it("is the one bar over a session tab: a manual asset session gets Start a chat, an agent's session does not", () => {
    const asset: OpenSession = { ...MANUAL, sessionId: "s-asset", vault: { kind: "personal", vaultId: "lineage-1" } };
    useOpenSessionsStore.setState({ sessions: [AGENTS, asset] });
    const { container, rerender } = render(<SessionDriverBar sessionId="s-asset" />);
    expect(container.querySelectorAll("[data-cv-manual-session-bar]")).toHaveLength(1);
    expect(bar()).toBeNull();
    expect(screen.getByRole("button", { name: "Start a chat about nas-01" })).toBeTruthy();

    rerender(<SessionDriverBar sessionId="s-dc" />);
    expect(container.querySelectorAll("[data-cv-manual-session-bar]")).toHaveLength(0);
    expect(container.querySelectorAll("[data-cv-session-driver]")).toHaveLength(1);
  });

  it("tells the user when the session could not be taken over", async () => {
    answer = false;
    render(<SessionDriverBar sessionId="s-dc" />);
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not take over hd-dc01", "It is closed, or it is not an agent's session."));
  });
});
