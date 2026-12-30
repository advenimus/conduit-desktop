import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Question } from "../../components/ai/ApprovalDialog";

let finishListing: (pending: Question[]) => void = () => undefined;
vi.mock("../../lib/electron", () => ({
  invoke: vi.fn(() => new Promise<Question[]>((resolve) => (finishListing = resolve))),
  listenSync: vi.fn(() => () => undefined),
}));

const { useNeedsYouFeed, useNeedsYouStore } = await import("../needsYouStore");

const waiting = (requestId: string) => ({ request_id: requestId }) as unknown as Question;

describe("the Needs you feed", () => {
  it("fills from the questions already waiting", async () => {
    const { unmount } = renderHook(() => useNeedsYouFeed());
    await act(async () => finishListing([waiting("q1")]));
    expect(useNeedsYouStore.getState().questions.map((q) => q.request_id)).toEqual(["q1"]);
    unmount();
  });

  it("leaves nothing behind when the screen closes before the list arrives", async () => {
    const { unmount } = renderHook(() => useNeedsYouFeed());
    const list = finishListing;
    unmount();
    await act(async () => list([waiting("q1")]));
    expect(useNeedsYouStore.getState().questions).toEqual([]);
  });
});
