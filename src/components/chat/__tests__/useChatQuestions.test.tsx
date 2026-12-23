import { act, renderHook } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import type { Question } from "../../ai/ApprovalDialog";

let finishListing: (pending: Question[]) => void = () => undefined;
vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(() => new Promise<Question[]>((resolve) => (finishListing = resolve))),
  listenSync: vi.fn(() => () => undefined),
}));

const { useChatQuestions } = await import("../useChatQuestions");

const waiting = (requestId: string, chatId: string) => ({ request_id: requestId, chat: { id: chatId } }) as unknown as Question;

describe("the questions of the chat shown", () => {
  it("does not take in the waiting list of a chat that was left before it arrived", async () => {
    const { result, rerender } = renderHook(({ id }) => useChatQuestions(id), { initialProps: { id: "chat-a" } });
    const listOfA = finishListing;
    rerender({ id: "chat-b" });
    await act(async () => listOfA([waiting("q-a", "chat-a")]));
    expect(result.current).toEqual([]);
  });

  it("lists the questions already waiting in the chat shown", async () => {
    const { result } = renderHook(() => useChatQuestions("chat-a"));
    await act(async () => finishListing([waiting("q-a", "chat-a"), waiting("q-b", "chat-b")]));
    expect(result.current.map((q) => q.request_id)).toEqual(["q-a"]);
  });
});
