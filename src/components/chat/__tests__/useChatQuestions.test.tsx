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

  it("never hands the chat just switched to the questions of the one before it, not even for one draw", async () => {
    const drawn: string[] = [];
    const { rerender } = renderHook(
      ({ id }) => {
        const questions = useChatQuestions(id);
        drawn.push(`${id}: ${questions.map((q) => q.request_id).join()}`);
        return questions;
      },
      { initialProps: { id: "chat-a" } },
    );
    await act(async () => finishListing([waiting("q-a", "chat-a")]));
    rerender({ id: "chat-b" });
    expect(drawn).not.toContain("chat-b: q-a");
  });

  it("hands out the same list while nothing changes", async () => {
    const { result, rerender } = renderHook(() => useChatQuestions("chat-a"));
    await act(async () => finishListing([waiting("q-a", "chat-a")]));
    const first = result.current;
    rerender();
    expect(result.current).toBe(first);
  });
});
