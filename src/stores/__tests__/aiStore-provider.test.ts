import { beforeEach, describe, expect, it, vi } from "vitest";

const handlers = vi.hoisted(() => new Map<string, (event: { payload: unknown }) => void>());
const invoke = vi.hoisted(() => vi.fn());
const info = vi.hoisted(() => vi.fn());
vi.mock("../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async (channel: string, fn: (event: { payload: unknown }) => void) => {
    handlers.set(channel, fn);
    return () => undefined;
  }),
}));
vi.mock("../../components/common/Toast", () => ({ toast: { info, error: vi.fn(), success: vi.fn(), warning: vi.fn() } }));

const { useAiStore, initEngineStreamListener } = await import("../aiStore");

beforeEach(() => {
  invoke.mockReset();
  info.mockReset();
  useAiStore.setState({ activeEngineType: "claude-code", engineAvailability: { "claude-code": true }, activeEngineSessionId: null, engineSignInLabel: null });
});

describe("a chat on the user's own provider", () => {
  it("says once, quietly, that a newer provider version is untested", async () => {
    invoke.mockResolvedValue({ id: "s-1", engineType: "claude-code", createdAt: "now", versionNote: "Claude Code 2.2.0 is newer than the version Conduit was tested with (2.1.335)." });
    await useAiStore.getState().createEngineSession();
    expect(info).toHaveBeenCalledWith("Claude Code 2.2.0 is newer than the version Conduit was tested with (2.1.335).");

    info.mockReset();
    invoke.mockResolvedValue({ id: "s-2", engineType: "claude-code", createdAt: "now" });
    await useAiStore.getState().createEngineSession();
    expect(info).not.toHaveBeenCalled();
  });

  it("keeps the sign-in method the chat's start-up reported", async () => {
    initEngineStreamListener();
    await vi.waitFor(() => expect(handlers.has("ai:engine-stream")).toBe(true));
    useAiStore.setState({ activeEngineSessionId: "s-1" });
    handlers.get("ai:engine-stream")!({ payload: { sessionId: "s-1", engineType: "claude-code", event: { type: "sign_in", label: "Claude subscription" } } });
    expect(useAiStore.getState().engineSignInLabel).toBe("Claude subscription");
  });
});
