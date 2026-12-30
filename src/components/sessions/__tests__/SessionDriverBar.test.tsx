/** The bar over a session's full tab says who is driving it, and offers Take over or Hand back. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import SessionDriverBar from "../SessionDriverBar";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { toast } from "../../common/Toast";
import { useSessionStore } from "../../../stores/sessionStore";
import { useChatSessionTabsStore } from "../../../stores/chatSessionTabsStore";

const openChat = vi.fn(async (_chatId: string) => {});
vi.mock("../../../stores/chatStore", () => ({ useChatStore: { getState: () => ({ openChat }) } }));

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
    expect(bar()?.textContent).toContain("Claude Code (self-declared) is driving hd-dc01");
    expect(bar()?.textContent).toContain("you can watch");

    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("session_take_over", { sessionId: "s-dc" }));
  });

  it("says the user has control after Take over, and Hand back asks the main process", async () => {
    useOpenSessionsStore.setState({ sessions: [{ ...AGENTS, takenOver: true }] });
    render(<SessionDriverBar sessionId="s-dc" />);
    expect(bar()?.dataset.cvSessionDriver).toBe("user");
    expect(bar()?.textContent).toContain("You have control of hd-dc01");
    expect(bar()?.textContent).toContain("the agent waits until you hand it back");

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

  it("is as high in every state, so the terminal under it never changes size", () => {
    const asset: OpenSession = { ...MANUAL, sessionId: "s-asset", vault: { kind: "personal", vaultId: "lineage-1" } };
    useOpenSessionsStore.setState({ sessions: [AGENTS, { ...AGENTS, sessionId: "s-taken", takenOver: true }, asset] });
    const bars = ["s-dc", "s-taken", "s-asset"].map((id) => render(<SessionDriverBar sessionId={id} />).container.firstElementChild!);
    expect(new Set(bars.map((el) => el.className)).size).toBe(1);
    expect(bars[0]).toHaveClass("h-part-title", "shrink-0");
  });

  it("cuts a chat's long name before the machine's, and says it whole in a tooltip only then", () => {
    render(<SessionDriverBar sessionId="s-dc" />);
    const agent = screen.getByText("Claude Code (self-declared)");
    expect(agent).toHaveClass("truncate", "shrink-9999");
    expect(screen.getByText("is driving hd-dc01")).toHaveClass("truncate");
    expect(screen.getByText("is driving hd-dc01").className).not.toMatch(/shrink/);
    fireEvent.mouseEnter(agent);
    expect(agent).not.toHaveAttribute("title");
    vi.spyOn(agent, "scrollWidth", "get").mockReturnValue(200);
    fireEvent.mouseEnter(agent);
    expect(agent).toHaveAttribute("title", "Claude Code (self-declared)");
  });

  it("has one space between its words, and the hint is whole, cut or gone, never only its dot", () => {
    useOpenSessionsStore.setState({ sessions: [AGENTS, { ...AGENTS, sessionId: "s-taken", takenOver: true }] });
    for (const [id, hint] of [["s-dc", "· you can watch"], ["s-taken", "· the agent waits until you hand it back"]]) {
      const { container } = render(<SessionDriverBar sessionId={id} />);
      const words = screen.getByText(hint).parentElement!;
      expect(container.contains(words)).toBe(true);
      // Under 80px of room the hint wraps to a second line, which a box one line high does not show.
      expect(words).toHaveClass("h-4", "flex-wrap", "overflow-hidden");
      expect(words.className).not.toMatch(/gap-/);
      expect(screen.getByText(hint)).toHaveClass("basis-20", "grow", "whitespace-pre");
      expect(words.textContent).toMatch(/\S · \S/);
      expect(words.textContent).not.toMatch(/ {2}/);
    }
    expect(screen.getByText("is driving hd-dc01")).toHaveClass("whitespace-pre");
  });

  it("tells the user when the session could not be taken over", async () => {
    answer = false;
    render(<SessionDriverBar sessionId="s-dc" />);
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not take over hd-dc01", "It is closed, or it is not an agent's session."));
  });

  it("offers Back to chat on a chat's session popped out to a tab of its own, and not in its chat's tab", () => {
    const CHATS: OpenSession = { ...AGENTS, sessionId: "s-sh", name: "Terminal", openedBy: { kind: "chat", chatId: "chat-1", name: "Patch" } };
    useOpenSessionsStore.setState({ sessions: [CHATS, AGENTS] });
    useSessionStore.getState().clearAll();
    useSessionStore.getState().addSession({ id: "s-sh", type: "local_shell", title: "Terminal", status: "connected", chatId: "chat-1" }, { activate: false });
    const { rerender } = render(<SessionDriverBar sessionId="s-sh" />);
    expect(screen.queryByRole("button", { name: "Back to chat" })).toBeNull();

    useSessionStore.getState().popOutSession("s-sh");
    rerender(<SessionDriverBar sessionId="s-sh" />);
    fireEvent.click(screen.getByRole("button", { name: "Back to chat" }));
    expect(useSessionStore.getState().sessions.find((s) => s.id === "s-sh")?.chatId).toBe("chat-1");
    expect(useChatSessionTabsStore.getState().shownByChat["chat-1"]).toBe("s-sh");
    expect(openChat).toHaveBeenCalledWith("chat-1");

    rerender(<SessionDriverBar sessionId="s-dc" />);
    expect(screen.queryByRole("button", { name: "Back to chat" })).toBeNull();
  });
});
