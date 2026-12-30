/** A store told what it already holds keeps its state, so nothing that draws from it draws again. */
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthState, UserProfile } from "../../types/auth";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

import { useAuthStore } from "../authStore";
import { useSessionStore } from "../sessionStore";
import { useTerminalChatStore } from "../terminalChatStore";
import { initTierSubscriptions, useTierStore } from "../tierStore";

/** What the store's state did while `act` ran: nothing, or it changed. */
async function changes(store: { subscribe: (fn: () => void) => () => void }, act: () => unknown): Promise<number> {
  const seen = vi.fn();
  const unsubscribe = store.subscribe(seen);
  await act();
  unsubscribe();
  return seen.mock.calls.length;
}

beforeEach(() => {
  invoke.mockReset();
  invoke.mockResolvedValue(undefined);
});

describe("the sessions", () => {
  const store = () => useSessionStore.getState();
  const own = () => store().sessions.find((s) => s.id === "s-1")!;

  beforeEach(() => {
    store().clearAll();
    store().addSession({ id: "s-1", type: "rdp", title: "web-01", status: "connected", error: null, metadata: { rdpWidth: 800 } }, { activate: false });
  });

  it.each([
    ["a title", () => store().updateSessionTitle("s-1", "web-01")],
    ["a status", () => store().updateSessionStatus("s-1", "connected")],
    ["details", () => store().updateSessionMetadata("s-1", { rdpWidth: 800 })],
    ["a title of a session that closed", () => store().updateSessionTitle("s-gone", "web-02")],
  ])("keep their state when told %s they hold", async (_what, tell) => {
    expect(await changes(useSessionStore, tell)).toBe(0);
  });

  it("take in what is new", () => {
    store().updateSessionTitle("s-1", "web-02");
    store().updateSessionMetadata("s-1", { rdpHeight: 600 });
    store().updateSessionStatus("s-1", "disconnected", "The host went away");
    expect(own()).toMatchObject({ title: "web-02", metadata: { rdpWidth: 800, rdpHeight: 600 }, status: "disconnected", error: "The host went away" });
    store().updateSessionStatus("s-1", "disconnected");
    expect(own().error).toBeNull();
  });
});

describe("the terminal chats", () => {
  const store = () => useTerminalChatStore.getState();
  const works = (...ids: string[]) => ids.map((sessionId) => ({ sessionId, working: true, live: sessionId === "pty-1" }));

  beforeEach(() => {
    useTerminalChatStore.setState({ chats: [{ id: "t-1", provider: "claude", startedAt: 1, sessionId: "pty-1", working: false, live: false }], openId: null, workingSessions: new Set(), liveSessions: new Set() });
  });

  it("keep their state when told the same terminals work, in any order", async () => {
    store().setWorking(works("pty-1", "pty-2"));
    expect(await changes(useTerminalChatStore, () => store().setWorking(works("pty-2", "pty-1")))).toBe(0);
  });

  it("keep the chats when only another terminal starts to work, and know of that one", () => {
    store().setWorking(works("pty-1"));
    const { chats } = store();
    store().setWorking(works("pty-1", "pty-2"));
    expect(store().chats).toBe(chats);
    store().start("codex");
    const added = store().chats[1].id;
    store().attach(added, "pty-2");
    expect(store().chats[1]).toMatchObject({ working: true, live: false });
  });

  it("take in a chat that goes quiet and one that stops", () => {
    store().setWorking(works("pty-1"));
    store().setWorking([{ sessionId: "pty-1", working: true, live: false }]);
    expect(store().chats[0]).toMatchObject({ working: true, live: false });
    store().setWorking([]);
    expect(store().chats[0]).toMatchObject({ working: false, live: false });
  });
});

describe("the account", () => {
  const PROFILE: UserProfile = {
    id: "u-1", display_name: "Sam", tier_id: "pro", is_team_member: false, primary_team_id: null, subscription_status: "active",
    tier: { name: "pro", display_name: "Pro", features: { max_connections: -1, mcp_enabled: true } }, created_at: "2026-01-01", updated_at: "2026-01-01",
  };
  const SIGNED_IN: AuthState = {
    user: { id: "u-1", email: "user@example.test", email_confirmed_at: "2026-01-01", created_at: "2026-01-01" },
    profile: PROFILE, isAuthenticated: true, emailConfirmed: true, authMode: "authenticated",
  };
  const store = () => useAuthStore.getState();
  /** The main process answers with new objects each time. */
  const answers = (value: unknown) => invoke.mockImplementation(async () => structuredClone(value));
  const initial = useAuthStore.getState();

  beforeEach(() => {
    useAuthStore.setState(initial, true);
    store().handleAuthStateChanged(structuredClone(SIGNED_IN));
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it.each([
    ["read again on a click back into the window", PROFILE, () => store().refreshProfile()],
    ["loaded again", PROFILE, () => store().loadProfile()],
    ["signed in again after the network came back", SIGNED_IN, () => store().tryReauthenticate()],
    ["sent again by the main process", SIGNED_IN, () => store().handleAuthStateChanged(structuredClone(SIGNED_IN))],
  ])("keeps its state when %s with nothing new", async (_what, answer, ask) => {
    answers(answer);
    expect(await changes(useAuthStore, ask)).toBe(0);
  });

  it("takes in a new plan, and keeps the user it is about", async () => {
    const { user } = store();
    answers({ ...SIGNED_IN, profile: { ...PROFILE, is_team_member: true, primary_team_id: "team-1" } });
    await store().tryReauthenticate();
    expect(store()).toMatchObject({ isTeamMember: true, teamId: "team-1" });
    expect(store().user).toBe(user);
  });

  it("goes on counting the days of a trial", async () => {
    vi.useFakeTimers({ toFake: ["Date"], now: new Date("2026-12-01T12:00:00Z") });
    initTierSubscriptions();
    answers({ ...PROFILE, subscription_status: "trialing", trial_ends_at: "2026-12-11T12:00:00Z" });
    await store().refreshProfile();
    expect(useTierStore.getState().trialDaysRemaining).toBe(10);
    vi.setSystemTime(new Date("2026-12-04T12:00:00Z"));
    await store().refreshProfile();
    expect(useTierStore.getState().trialDaysRemaining).toBe(7);
  });
});
