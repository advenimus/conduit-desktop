import { describe, expect, it } from "vitest";
import { useChatListStore } from "../../stores/chatListStore";
import { openerLabel, sessionVaultLabel } from "../openSessionLabels";
import type { OpenVaultView } from "../../stores/open-vault-list";

const WORK: OpenVaultView = { id: "lineage-1", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", unlocked: true, lockedReason: null };
const CLINIC: OpenVaultView = { id: "tv-1", kind: "team", name: "Birchwood Clinic", teamId: "org-1", unlocked: true, lockedReason: null };

describe("openerLabel", () => {
  it("says You for the user's own sessions", () => {
    expect(openerLabel({ kind: "manual" })).toBe("You");
  });

  it("marks an external agent's name as self-declared, since agents name themselves", () => {
    expect(openerLabel({ kind: "external_agent", name: "Claude Code" })).toBe("Claude Code (self-declared)");
  });

  it("names a chat's session by its chat", () => {
    expect(openerLabel({ kind: "chat", chatId: "chat-1", name: "Patch the web servers" })).toBe("Patch the web servers");
  });

  it("names a chat's session by the name the chat has now", () => {
    useChatListStore.setState({ items: [{ chatId: "chat-1", provider: "codex", title: "Web server patching", createdAt: 1, updatedAt: 1, pinned: false, archived: false, live: true, running: false, paused: false }] });
    expect(openerLabel({ kind: "chat", chatId: "chat-1", name: "Patch the web servers" })).toBe("Web server patching");
    useChatListStore.setState({ items: [] });
  });

  it("calls a chat with no name yet a new chat", () => {
    expect(openerLabel({ kind: "chat", chatId: "chat-1", name: "" })).toBe("New chat");
  });

  it("calls an agent that gave no name an unnamed agent", () => {
    expect(openerLabel({ kind: "external_agent", name: null })).toBe("Unnamed agent");
  });
});

describe("sessionVaultLabel", () => {
  it("names a personal vault by its file and a team vault by its name", () => {
    expect(sessionVaultLabel({ kind: "personal", vaultId: "lineage-1" }, [WORK, CLINIC])).toBe("Work");
    expect(sessionVaultLabel({ kind: "team", vaultId: "tv-1" }, [WORK, CLINIC])).toBe("Birchwood Clinic");
  });

  it("says No vault for a session of none, and falls back when the vault is not listed", () => {
    expect(sessionVaultLabel(null, [WORK])).toBe("No vault");
    expect(sessionVaultLabel({ kind: "team", vaultId: "tv-9" }, [WORK])).toBe("Team vault");
    expect(sessionVaultLabel({ kind: "personal", vaultId: "lineage-9" }, [WORK])).toBe("Personal vault");
  });
});
