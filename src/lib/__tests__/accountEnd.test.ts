/** What the window holds for one account goes when that account signs out or another takes its place. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthState } from "../../types/auth";

const invoke = vi.hoisted(() => vi.fn(async () => undefined));
vi.mock("../electron", () => ({ invoke, listen: vi.fn(), listenSync: vi.fn() }));

const { useAuthStore } = await import("../../stores/authStore");
const { chatDrafts, useChatStore } = await import("../../stores/chatStore");
const { useChatListStore } = await import("../../stores/chatListStore");
const { useChatListUiStore } = await import("../../stores/chatListUiStore");
const { useScheduledChatsStore } = await import("../../stores/scheduledChatsStore");
const { useArticleTabsStore } = await import("../../stores/articleTabsStore");
const { useTerminalChatStore } = await import("../../stores/terminalChatStore");
const { useTeamStore } = await import("../../stores/teamStore");
const { useVaultStore } = await import("../../stores/vaultStore");
const { newTranscript } = await import("../chatEvents");
const { followAccount } = await import("../accountEnd");

const user = (id: string) => ({ id, email: `${id}@example.test`, email_confirmed_at: null, created_at: "2026-01-01T00:00:00Z" });
const signedIn = (id: string): AuthState => ({ user: user(id), profile: null, isAuthenticated: true, emailConfirmed: true, authMode: "authenticated" });
const SIGNED_OUT: AuthState = { user: null, profile: null, isAuthenticated: false, emailConfirmed: false };

const initial = {
  auth: useAuthStore.getState(),
  chat: useChatStore.getState(),
  list: useChatListStore.getState(),
  ui: useChatListUiStore.getState(),
  scheduled: useScheduledChatsStore.getState(),
  articles: useArticleTabsStore.getState(),
  terminal: useTerminalChatStore.getState(),
  team: useTeamStore.getState(),
  vault: useVaultStore.getState(),
};

let stop = () => {};
beforeEach(() => {
  useAuthStore.setState(initial.auth, true);
  useChatStore.setState(initial.chat, true);
  useChatListStore.setState(initial.list, true);
  useChatListUiStore.setState(initial.ui, true);
  useScheduledChatsStore.setState(initial.scheduled, true);
  useArticleTabsStore.setState(initial.articles, true);
  useTerminalChatStore.setState(initial.terminal, true);
  useTeamStore.setState(initial.team, true);
  useVaultStore.setState(initial.vault, true);
  stop = followAccount();
});
afterEach(() => stop());

const RUNNING = "0b6f4a52-5d1e-4a3c-9e55-2f0c1f6a7d10";
const PARKED = "7c1e2d34-1111-4a3c-9e55-2f0c1f6a7d10";

/** Account A at work: a chat shown and one out of sight, unsent text, a search, an open article, a dialog. */
function aAtWork() {
  useAuthStore.getState().handleAuthStateChanged(signedIn("a"));
  const shelf = chatDrafts("a");
  shelf.set("new", "the root password is");
  shelf.set(RUNNING, "and the backup key");
  const transcript = { ...newTranscript("claude"), messages: [{ role: "user" as const, id: "m0", text: "Check web-01" }] };
  useChatStore.setState({
    chatId: RUNNING,
    transcript,
    context: { kind: "asset", asset: { id: "e-1", name: "web-01", type: "ssh" }, vault: { id: "v-1", name: "Clinic" } },
    pending: "and the logs",
    parked: { [PARKED]: { transcript, pending: null, sendError: null } },
  });
  useChatListStore.setState({
    items: [{ chatId: RUNNING, provider: "claude", title: "Clinic firewall", createdAt: 1, updatedAt: 1, pinned: false, archived: false, live: true, running: false, paused: false }],
    query: "firewall",
    matches: [RUNNING],
    snippets: { [RUNNING]: "the firewall rule" },
  });
  useChatListUiStore.getState().open({ kind: "rename", entry: { kind: "chat", chat: useChatListStore.getState().items[0] } as never });
  useScheduledChatsStore.setState({ items: [{ id: "s-1", name: "Nightly clinic check" } as never], saving: "saved" });
  useArticleTabsStore.getState().openTab("knowledge", { vaultId: "v-1", articleId: "art-1" });
  useTeamStore.setState({ team: { id: "t-1", name: "Clinic" } as never, myRole: "admin", teamVaults: [{ id: "tv-1", name: "Clinic vault" } as never], members: [{ user_id: "a" } as never] });
  useTerminalChatStore.getState().start("claude");
  useTerminalChatStore.getState().attach(useTerminalChatStore.getState().openId!, "agent-term-1");
  useVaultStore.setState({ autoConnectError: "Clinic team vault: not reachable" });
  return shelf;
}

function expectNothingOfA() {
  const chat = useChatStore.getState();
  expect(chat.chatId).toBeNull();
  expect(chat.transcript.messages).toEqual([]);
  expect(chat.context).toBeNull();
  expect(chat.pending).toBeNull();
  expect(chat.parked).toEqual({});
  expect(chat.composerDrafts).toEqual({});
  expect(chat.savedFor).toBeUndefined();
  const list = useChatListStore.getState();
  expect([list.items, list.query, list.matches, list.snippets]).toEqual([[], "", null, {}]);
  expect(useChatListUiStore.getState().dialog).toBeNull();
  expect(useScheduledChatsStore.getState().items).toEqual([]);
  expect(useArticleTabsStore.getState().byHost).toEqual({});
  expect(useTerminalChatStore.getState()).toMatchObject({ chats: [], openId: null });
  expect(useTeamStore.getState()).toMatchObject({ team: null, myRole: null, teamVaults: [], members: [] });
  expect(useVaultStore.getState().autoConnectError).toBeNull();
}

describe("when the signed-in account ends", () => {
  it("lets go of everything held for it at sign-out, and text its message box keeps afterwards is dropped", () => {
    const shelf = aAtWork();
    useAuthStore.getState().handleAuthStateChanged(SIGNED_OUT);
    expectNothingOfA();
    shelf.set("new", "typed as the box closed");
    expect(useChatStore.getState().composerDrafts).toEqual({});
  });

  it("shows the next account none of it, the next account's own new chat box included", () => {
    const shelf = aAtWork();
    useAuthStore.getState().handleAuthStateChanged(signedIn("b"));
    expectNothingOfA();
    shelf.set("new", "typed as the box closed");
    expect(chatDrafts("b").get("new")).toBeUndefined();
    chatDrafts("b").set("new", "b's own words");
    expect(chatDrafts("b").get("new")).toBe("b's own words");
    expect(shelf.get("new")).toBeUndefined();
  });

  it("drops the answers to what it asked about its team, when they come after it ended", async () => {
    aAtWork();
    const answers = new Map<string, (value: unknown) => void>();
    invoke.mockImplementation(((channel: string) => new Promise((done) => answers.set(channel, done))) as never);
    const { loadTeam, loadMembers, loadTeamVaults, checkInvitations, loadAuditLog } = useTeamStore.getState();
    const asked = Promise.all([loadTeam(), loadMembers(), loadTeamVaults(), checkInvitations(), loadAuditLog()]);
    useAuthStore.getState().handleAuthStateChanged(signedIn("b"));
    for (const [channel, done] of answers) done(channel === "team_get" ? { id: "t-1" } : channel === "team_get_my_role" ? "admin" : [{ id: "of-a" }]);
    expect((await asked)[4]).toBeNull();
    invoke.mockImplementation(async () => undefined);
    expect([...answers.keys()].sort()).toEqual(["team_audit_log", "team_check_invitations", "team_get", "team_get_members", "team_get_my_role", "team_vault_list"]);
    expect(useTeamStore.getState()).toMatchObject({ team: null, myRole: null, members: [], teamVaults: [], pendingInvitations: [], isLoading: false });
  });

  it("keeps everything while the same account goes offline and back", () => {
    aAtWork();
    useAuthStore.getState().handleAuthStateChanged({ ...signedIn("a"), isAuthenticated: false, authMode: "cached" });
    useAuthStore.getState().handleAuthStateChanged(signedIn("a"));
    expect(chatDrafts("a").get("new")).toBe("the root password is");
    expect(useChatStore.getState().parked[PARKED]).toBeDefined();
    expect(useChatListStore.getState().query).toBe("firewall");
  });

  it("keeps what was typed in local mode when an account signs in from it", () => {
    chatDrafts(null).set("new", "local words");
    useAuthStore.getState().handleAuthStateChanged(signedIn("a"));
    expect(useChatStore.getState().composerDrafts).toEqual({ new: "local words" });
  });
});
