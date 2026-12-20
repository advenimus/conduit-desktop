/** A question answered while the window lists the waiting ones never comes back as a question. */
import { act, render, renderHook, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, Set<(e: { payload: unknown }) => void>>());
vi.mock("../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    const set = listeners.get(channel) ?? new Set();
    set.add(handler);
    listeners.set(channel, set);
    return () => set.delete(handler);
  }),
}));

import ApprovalDialog from "../ApprovalDialog";
import { useNeedsYouFeed, useNeedsYouStore } from "../../../stores/needsYouStore";
import { useChatQuestions } from "../../chat/useChatQuestions";

const question = (id: string, chat: { id: string; name: string } | null) => ({
  request_id: id,
  kind: "normal",
  choices: ["once", "deny"],
  vault: { id: "vault-a", name: "Northwind IT" },
  agent_name: "Claude",
  chat,
  detail: { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: `run ${id}` },
});

const CHAT = { id: "chat-1", name: "Check the disks" };

function answered(requestId: string) {
  act(() => listeners.get("mcp:approval_resolved")?.forEach((fn) => fn({ payload: { request_id: requestId } })));
}

/** The waiting list as main built it, handed over when the test says so. */
function listOnCue(pending: unknown[]) {
  let hand!: () => void;
  invoke.mockImplementation((channel: string) => (channel === "approval_list_pending" ? new Promise((resolve) => (hand = () => resolve(pending))) : Promise.resolve(undefined)));
  return () => act(async () => hand());
}

beforeEach(() => {
  listeners.clear();
  invoke.mockReset();
  useNeedsYouStore.setState({ questions: [] });
});

describe("questions answered while the waiting list is on its way", () => {
  it("are left out of Needs you", async () => {
    const land = listOnCue([question("q1", CHAT), question("q2", CHAT)]);
    renderHook(() => useNeedsYouFeed());
    answered("q1");
    await land();
    expect(useNeedsYouStore.getState().questions.map((q) => q.request_id)).toEqual(["q2"]);
  });

  it("are left out of the chat's questions", async () => {
    const land = listOnCue([question("q1", CHAT), question("q2", CHAT)]);
    const { result } = renderHook(() => useChatQuestions(CHAT.id));
    answered("q1");
    await land();
    expect(result.current.map((q) => q.request_id)).toEqual(["q2"]);
  });

  it("are not asked again by the approval dialog", async () => {
    const land = listOnCue([question("q1", null)]);
    render(<ApprovalDialog />);
    answered("q1");
    await land();
    expect(screen.queryByText("run q1")).toBeNull();
  });
});
