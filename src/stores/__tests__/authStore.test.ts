import { beforeEach, describe, expect, it, vi } from "vitest";
import type { AuthState } from "../../types/auth";

const invoke = vi.fn();
vi.mock("../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));

const { useAuthStore } = await import("../authStore");

const SIGNED_OUT: AuthState = { user: null, profile: null, isAuthenticated: false, emailConfirmed: false };
const USER = { id: "u1", email: "user@example.test", email_confirmed_at: "2026-01-01T00:00:00Z", created_at: "2026-01-01T00:00:00Z" };

const initial = useAuthStore.getState();

beforeEach(() => {
  invoke.mockReset();
  useAuthStore.setState(initial, true);
});

async function startedInLocalMode(): Promise<void> {
  invoke.mockResolvedValueOnce({ ...SIGNED_OUT, authMode: "local" });
  await useAuthStore.getState().initialize();
}

describe("auth mode on start with no account session", () => {
  it("stays in local mode when the signed-out notice arrives after the start answer", async () => {
    await startedInLocalMode();
    useAuthStore.getState().handleAuthStateChanged(SIGNED_OUT);
    expect(useAuthStore.getState().authMode).toBe("local");
  });

  it("is in local mode when the signed-out notice arrives before the start answer", async () => {
    useAuthStore.getState().handleAuthStateChanged(SIGNED_OUT);
    await startedInLocalMode();
    expect(useAuthStore.getState().authMode).toBe("local");
  });

  it("shows sign-in when local mode was never chosen", async () => {
    invoke.mockResolvedValueOnce(SIGNED_OUT);
    await useAuthStore.getState().initialize();
    useAuthStore.getState().handleAuthStateChanged(SIGNED_OUT);
    expect(useAuthStore.getState().authMode).toBeNull();
  });
});

describe("auth changes after start", () => {
  it("a sign-in from local mode becomes the signed-in mode", async () => {
    await startedInLocalMode();
    useAuthStore.getState().handleAuthStateChanged({ ...SIGNED_OUT, user: USER, isAuthenticated: true, emailConfirmed: true, authMode: "authenticated" });
    expect(useAuthStore.getState().authMode).toBe("authenticated");
  });

  it("an account session that ends returns a signed-in user to sign-in with the reason", () => {
    useAuthStore.setState({ authMode: "authenticated", isAuthenticated: true, user: USER });
    useAuthStore.getState().handleAuthStateChanged({ ...SIGNED_OUT, signOutReason: "Your session ended." });
    expect(useAuthStore.getState()).toMatchObject({ authMode: null, isAuthenticated: false, user: null, error: "Your session ended." });
  });
});
