/** A session an agent opens shows as a card in the chat, with who drives it and Take over or Hand back. */
import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import SessionCard from "../SessionCard";
import { useOpenSessionsStore, type OpenSession } from "../../../stores/openSessionsStore";
import { openBesideChat } from "../../../lib/openBesideChat";

vi.mock("../../common/Toast", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
vi.mock("../../../lib/openBesideChat", () => ({ openBesideChat: vi.fn() }));
vi.mock("../SessionPreview", () => ({ default: () => <div data-testid="preview" /> }));

const DC: OpenSession = {
  sessionId: "s-dc", name: "hd-dc01", connectionType: "rdp", vault: null, entryId: "e-2",
  openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: false,
};

const calls: string[] = [];
const invoke = vi.fn(async (channel: string) => {
  calls.push(channel);
  return true;
});

beforeEach(() => {
  calls.length = 0;
  invoke.mockClear();
  vi.mocked(openBesideChat).mockReset();
  vi.mocked(openBesideChat).mockImplementation(() => calls.push("open beside chat"));
  window.electron = { platform: "darwin", invoke, send: vi.fn(), on: vi.fn(() => () => undefined), removeListener: vi.fn() };
  useOpenSessionsStore.setState({ sessions: [DC] });
});

const card = () => document.querySelector<HTMLElement>("[data-cv-session-card]");

describe("SessionCard", () => {
  it("shows the agent's session with a live picture, and says the agent is using it", () => {
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.dataset.cvSessionCard).toBe("agent");
    expect(card()?.textContent).toContain("hd-dc01");
    expect(card()?.textContent).toContain("RDP");
    expect(card()?.textContent).toContain("Agent is using it");
    expect(screen.getByTestId("preview")).toBeTruthy();
    expect(screen.queryByRole("button", { name: "Open in tab" })).toBeNull();
  });

  it("Take over always opens the full tab beside the chat, then takes the session over", async () => {
    render(<SessionCard sessionId="s-dc" />);
    fireEvent.click(screen.getByRole("button", { name: "Take over" }));
    await waitFor(() => expect(calls).toEqual(["open beside chat", "session_take_over"]));
    expect(openBesideChat).toHaveBeenCalledWith(DC);
    expect(invoke).toHaveBeenCalledWith("session_take_over", { sessionId: "s-dc" });
  });

  it("clicking the live picture shows the session and leaves the agent driving", () => {
    render(<SessionCard sessionId="s-dc" />);
    fireEvent.click(screen.getByRole("button", { name: "Show session" }));
    expect(openBesideChat).toHaveBeenCalledWith(DC);
    expect(invoke).not.toHaveBeenCalled();
  });

  it("the live picture works from the keyboard", () => {
    render(<SessionCard sessionId="s-dc" />);
    const picture = screen.getByRole("button", { name: "Show session" });
    // A real button: the browser turns Enter and Space into a click.
    expect(picture).toBeInstanceOf(HTMLButtonElement);
    expect(picture.tabIndex).toBe(0);
  });

  it("after Take over says the user has control, and Hand back gives it to the agent", async () => {
    useOpenSessionsStore.setState({ sessions: [{ ...DC, takenOver: true }] });
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.dataset.cvSessionCard).toBe("user");
    expect(card()?.textContent).toContain("You have control");
    expect(card()?.textContent).not.toContain("The agent waits on this session");
    expect(screen.getByRole("button", { name: "Hand back" })).toHaveAttribute("title", "The agent waits on this session until you hand it back.");
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    fireEvent.click(screen.getByRole("button", { name: "Hand back" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("session_hand_back", { sessionId: "s-dc" }));
  });

  it("a session the user opened has no Take over, only its live picture to show it", () => {
    useOpenSessionsStore.setState({ sessions: [{ ...DC, openedBy: { kind: "manual" } }] });
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.dataset.cvSessionCard).toBe("manual");
    expect(card()?.textContent).toContain("Opened by you");
    expect(screen.queryByRole("button", { name: "Take over" })).toBeNull();
    expect(screen.getByRole("button", { name: "Show session" })).toBeTruthy();
  });

  it("a session that ended shows as closed, with no picture and no actions", () => {
    useOpenSessionsStore.setState({ sessions: [] });
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.dataset.cvSessionCard).toBe("closed");
    expect(card()?.textContent).toContain("This session is closed");
    expect(screen.queryByTestId("preview")).toBeNull();
    expect(screen.queryByRole("button")).toBeNull();
  });

  it("a session that ended still says of which kind and vault it was, so two of the same name are told apart", () => {
    useOpenSessionsStore.setState({ sessions: [{ ...DC, vault: { kind: "personal", vaultId: "v-1" } }] });
    render(<SessionCard sessionId="s-dc" />);
    act(() => useOpenSessionsStore.setState({ sessions: [] }));
    expect(card()?.textContent).toMatch(/This session is closed ?· RDP in /);
  });

  it.each([
    ["the agent's", DC],
    ["the user's own", { ...DC, openedBy: { kind: "manual" } } as OpenSession],
    ["one taken over", { ...DC, takenOver: true }],
  ])("shows the live dot for an open session, %s, as on Home", (_whose, session) => {
    useOpenSessionsStore.setState({ sessions: [session] });
    render(<SessionCard sessionId="s-dc" />);
    const dots = [...card()!.querySelectorAll("[data-cv-state]")];
    expect(dots.map((dot) => dot.getAttribute("data-cv-state"))).toEqual(["connected"]);
    // With nothing to press the dot ends the line; an empty box after it would push it in.
    expect(dots[0].nextElementSibling?.querySelector("button")).toEqual(session.openedBy.kind === "manual" ? undefined : expect.any(HTMLButtonElement));
    act(() => useOpenSessionsStore.setState({ sessions: [] }));
    expect(card()?.querySelector("[data-cv-state]")).toBeNull();
  });

  it("a chat's own session: its agent drives it, and its state says when it closes", () => {
    useOpenSessionsStore.setState({ sessions: [{ ...DC, openedBy: { kind: "chat", chatId: "chat-1", name: "Patch servers" } }] });
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.dataset.cvSessionCard).toBe("agent");
    expect(card()?.textContent).toContain("Agent is using it");
    expect(card()?.querySelector('[title="Closes 30 min after the agent is done"]')?.textContent).toBe("Agent is using it");
    expect(screen.getByRole("button", { name: "Take over" })).toBeTruthy();
  });

  it("a chat's session the user took over stays open, so the card does not say it closes", () => {
    useOpenSessionsStore.setState({ sessions: [{ ...DC, openedBy: { kind: "chat", chatId: "chat-1", name: "Patch servers" }, takenOver: true }] });
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.dataset.cvSessionCard).toBe("user");
    expect(card()?.textContent).not.toContain("Closes 30 min");
  });

  it("an outside agent's session does not say it closes", () => {
    render(<SessionCard sessionId="s-dc" />);
    expect(card()?.textContent).not.toContain("Closes 30 min");
  });
});

describe("SessionCard given another session", () => {
  it("shows nothing it kept for the first session", () => {
    const { rerender } = render(<SessionCard sessionId="s-dc" />);
    expect(card()?.textContent).toContain("hd-dc01");
    useOpenSessionsStore.setState({ sessions: [] });
    rerender(<SessionCard sessionId="s-other" />);
    expect(card()?.textContent).not.toContain("hd-dc01");
    expect(card()?.textContent).not.toContain("RDP");
  });
});
