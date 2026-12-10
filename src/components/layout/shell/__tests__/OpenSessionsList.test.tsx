import { beforeEach, describe, expect, it, vi } from "vitest";
import { fireEvent, render } from "@testing-library/react";
import OpenSessionsList from "../OpenSessionsList";
import { useOpenSessionsStore, type OpenSession } from "../../../../stores/openSessionsStore";
import { useSessionStore } from "../../../../stores/sessionStore";
import { findLeaf, useLayoutStore } from "../../../../stores/layoutStore";
import { useVaultStore } from "../../../../stores/vaultStore";
import { toast } from "../../../common/Toast";
import { useChatListStore } from "../../../../stores/chatListStore";

vi.mock("../../../common/Toast", () => ({ toast: { info: vi.fn(), success: vi.fn(), error: vi.fn() } }));
const openChat = vi.fn(async (_chatId: string) => {});
vi.mock("../../../../stores/chatStore", () => ({ useChatStore: { getState: () => ({ openChat }) } }));

const NAS: OpenSession = {
  sessionId: "s-nas", name: "nas-01", connectionType: "ssh",
  vault: { kind: "personal", vaultId: "lineage-1" }, entryId: "e-1", openedBy: { kind: "manual" }, takenOver: false,
};
const DC: OpenSession = {
  sessionId: "s-dc", name: "hd-dc01", connectionType: "rdp",
  vault: { kind: "team", vaultId: "tv-1" }, entryId: "e-2", openedBy: { kind: "external_agent", name: "Claude Code" }, takenOver: false,
};
const PORTAL: OpenSession = {
  sessionId: "s-web", name: "Web portal.example", connectionType: "web",
  vault: null, entryId: null, openedBy: { kind: "external_agent", name: null }, takenOver: false,
};

const SHELL: OpenSession = {
  sessionId: "s-shell", name: "web-01", connectionType: "ssh",
  vault: { kind: "personal", vaultId: "lineage-1" }, entryId: "e-3", openedBy: { kind: "chat", chatId: "chat-1", name: "Patch servers" }, takenOver: false,
};

function setup(sessions: OpenSession[]) {
  useOpenSessionsStore.setState({ sessions });
  const view = render(<OpenSessionsList />);
  const rows = () => [...view.container.querySelectorAll<HTMLElement>("[data-cv-open-session]")];
  const row = (id: string) => view.container.querySelector<HTMLElement>(`[data-cv-open-session="${id}"]`)!;
  return { ...view, rows, row };
}

beforeEach(() => {
  vi.mocked(toast.info).mockReset();
  useVaultStore.setState({
    openVaults: [
      { id: "lineage-1", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", unlocked: true, lockedReason: null },
      { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", unlocked: true, lockedReason: null },
    ],
  });
  useSessionStore.setState({
    sessions: [
      { id: "__chat__", type: "chat", title: "Chat", status: "connected" },
      { id: "s-nas", type: "ssh", title: "nas-01", status: "connected" },
      { id: "s-dc", type: "rdp", title: "hd-dc01", status: "connected" },
    ],
  });
  useLayoutStore.setState({
    root: {
      type: "branch", id: "br", direction: "horizontal", sizes: [50, 50],
      children: [
        { type: "leaf", id: "pane-a", sessionIds: ["__chat__", "s-nas"], activeSessionId: "__chat__" },
        { type: "leaf", id: "pane-b", sessionIds: ["s-dc"], activeSessionId: "s-dc" },
      ],
    },
    focusedPaneId: "pane-b",
  });
});

describe("Open sessions list", () => {
  it("lists every live session with its vault and its owner", () => {
    const { rows, getByRole } = setup([NAS, DC, PORTAL]);
    expect(getByRole("region", { name: "Open sessions" })).toBeTruthy();
    expect(rows().map((r) => r.textContent)).toEqual([
      expect.stringMatching(/nas-01.*Work.*You/),
      expect.stringMatching(/hd-dc01.*Birchwood Clinic.*Claude Code \(self-declared\)/),
      expect.stringMatching(/Web portal\.example.*No vault.*Unnamed agent/),
    ]);
  });

  it("names a session as its tab does, so one session has one name", () => {
    const shell: OpenSession = { sessionId: "s-term", name: "Local Shell", connectionType: "local_shell", vault: null, entryId: null, openedBy: { kind: "manual" }, takenOver: false };
    useSessionStore.setState({ sessions: [{ id: "s-term", type: "local_shell", title: "Terminal", status: "connected" }] });
    const { row } = setup([shell]);
    expect(row("s-term").textContent).toContain("Terminal");
    expect(row("s-term").textContent).not.toContain("Local Shell");
  });

  it("keeps the session's own name when no tab shows it", () => {
    const { row } = setup([PORTAL]);
    expect(row("s-web").textContent).toContain("Web portal.example");
  });

  it("shows how many sessions are open, and nothing at all when none is", () => {
    const { container, rerender } = setup([NAS, DC]);
    expect(container.querySelector("[data-cv-open-sessions-count]")?.textContent).toBe("2");
    useOpenSessionsStore.setState({ sessions: [] });
    rerender(<OpenSessionsList />);
    expect(container.querySelector("[data-cv-open-sessions]")).toBeNull();
  });

  it("brings a session's tab forward in the pane that holds it", () => {
    const { row } = setup([NAS, DC]);
    fireEvent.click(row("s-nas"));
    const pane = findLeaf(useLayoutStore.getState().root, "pane-a");
    expect(pane?.activeSessionId).toBe("s-nas");
    expect(useLayoutStore.getState().focusedPaneId).toBe("pane-a");
    expect(toast.info).not.toHaveBeenCalled();
  });

  it("opens no tab for an agent's session that has none, and says the agent keeps it", () => {
    const { row } = setup([PORTAL]);
    const before = useLayoutStore.getState().root;
    fireEvent.click(row("s-web"));
    expect(useLayoutStore.getState().root).toBe(before);
    expect(useSessionStore.getState().sessions.map((s) => s.id)).not.toContain("s-web");
    expect(toast.info).toHaveBeenCalledWith("Web portal.example has no tab", expect.stringContaining("agent"));
  });
});

describe("a chat's session in the Open sessions list", () => {
  it("names the chat that owns it, by the chat's name now", () => {
    useChatListStore.setState({ items: [{ chatId: "chat-1", provider: "claude", title: "Patch the web servers", createdAt: 1, updatedAt: 1, pinned: false, archived: false, live: true, running: false, paused: false }] });
    const { row } = setup([SHELL]);
    expect(row("s-shell").textContent).toMatch(/web-01.*Work.*Patch the web servers/);
    useChatListStore.setState({ items: [] });
  });

  it("opens the chat that owns it on click", () => {
    const { row } = setup([SHELL]);
    expect(row("s-shell").textContent).toContain("Patch servers");
    fireEvent.click(row("s-shell"));
    expect(openChat).toHaveBeenCalledWith("chat-1");
    const pane = findLeaf(useLayoutStore.getState().root, "pane-a");
    expect(pane?.activeSessionId).toBe("__chat__");
    expect(toast.info).not.toHaveBeenCalled();
  });
});
