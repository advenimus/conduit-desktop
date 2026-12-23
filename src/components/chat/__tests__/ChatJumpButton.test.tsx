/** The jump button tells the chat's scrolling what it is about to do, so its smooth scroll never reads as the user's own. */
import { act, fireEvent, render, screen } from "@testing-library/react";
import { useRef } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ChatJumpButton from "../ChatJumpButton";
import type { Question } from "../../ai/ApprovalQuestionBody";

const scroll = { follow: vi.fn(), hold: vi.fn() };
const scrollIntoView = vi.fn();

function Chat({ questions = [] }: { questions?: Question[] }) {
  const scroller = useRef<HTMLDivElement>(null);
  return (
    <>
      <div ref={scroller} data-testid="scroller">
        {questions.map((q) => (
          <div key={q.request_id} data-cv-chat-question={q.request_id}>
            <button type="button">Allow once</button>
          </div>
        ))}
      </div>
      <ChatJumpButton scroller={scroller} scroll={scroll} questions={questions} chatKey="chat-1" />
    </>
  );
}

beforeEach(() => {
  vi.clearAllMocks();
  Element.prototype.scrollIntoView = scrollIntoView;
});

describe("the jump button", () => {
  it("follows the chat again when it jumps to the latest text", () => {
    render(<Chat />);
    const scroller = screen.getByTestId("scroller");
    Object.defineProperty(scroller, "scrollHeight", { value: 1000 });
    act(() => void fireEvent.scroll(scroller));
    fireEvent.click(screen.getByRole("button", { name: "Jump to latest" }));
    expect(scroll.follow).toHaveBeenCalledTimes(1);
    expect(scroll.hold).not.toHaveBeenCalled();
  });

  it("holds the chat before it scrolls to a waiting question", () => {
    render(<Chat questions={[{ request_id: "q1" } as Question]} />);
    fireEvent.click(screen.getByRole("button", { name: "Jump to the question waiting for your OK" }));
    expect(scroll.hold).toHaveBeenCalledTimes(1);
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: "smooth", block: "center" });
    expect(scroll.hold.mock.invocationCallOrder[0]).toBeLessThan(scrollIntoView.mock.invocationCallOrder[0]);
    expect(scroll.follow).not.toHaveBeenCalled();
  });
});

describe("the dot for a question out of view", () => {
  const watched = new Set<Element>();
  let report: (entries: Array<{ target: Element; intersectionRatio: number }>) => void;
  const boxWatchers = new Set<() => void>();
  let chatHeight: number;

  beforeEach(() => {
    watched.clear();
    boxWatchers.clear();
    chatHeight = 600;
    vi.spyOn(Element.prototype, "clientHeight", "get").mockImplementation(() => chatHeight);
    vi.stubGlobal("IntersectionObserver", class {
      constructor(callback: typeof report) { report = callback; }
      observe(el: Element) { watched.add(el); }
      unobserve(el: Element) { watched.delete(el); }
      disconnect() { watched.clear(); }
    });
    vi.stubGlobal("ResizeObserver", class {
      constructor(private readonly callback: () => void) {}
      observe() { boxWatchers.add(this.callback); }
      disconnect() { boxWatchers.delete(this.callback); }
    });
  });
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const ask = (...ids: string[]) => ids.map((id) => ({ request_id: id }) as Question);
  const card = (id: string) => document.querySelector(`[data-cv-chat-question="${id}"]`)!;
  const dot = () => document.querySelector("[data-cv-chat-jump-dot]") !== null;
  /** The browser says how much of each question it watches can be seen; a question it does not watch gets no report. */
  const sees = (ratios: Record<string, number>) => act(() => report(Object.entries(ratios).filter(([id]) => watched.has(card(id))).map(([id, intersectionRatio]) => ({ target: card(id), intersectionRatio }))));
  const sizeTo = (height: number) => act(() => { chatHeight = height; boxWatchers.forEach((changed) => changed()); });

  it("waits for the browser to say where the question is", () => {
    render(<Chat questions={ask("q1")} />);
    expect(dot()).toBe(false);
    sees({ q1: 0 });
    expect(dot()).toBe(true);
    sees({ q1: 1 });
    expect(dot()).toBe(false);
  });

  it("does not show for a second question until the browser says where that one is", () => {
    const { rerender } = render(<Chat questions={ask("q1")} />);
    sees({ q1: 1 });
    rerender(<Chat questions={ask("q1", "q2")} />);
    expect(dot()).toBe(false);
    sees({ q2: 0 });
    expect(dot()).toBe(true);
  });

  it.each([["in view", 1, false], ["out of view", 0, true]])("keeps its answer for a question %s that moves to its tool row, until the browser says where it is now", async (_where, ratio, shown) => {
    render(<Chat questions={ask("q1")} />);
    sees({ q1: ratio });
    await act(async () => card("q1").replaceWith(card("q1").cloneNode(true)));
    expect(dot()).toBe(shown);
    sees({ q1: 1 - ratio });
    expect(dot()).toBe(!shown);
  });

  it("does not take a chat behind another tab for a question out of view", () => {
    render(<Chat questions={ask("q1")} />);
    sees({ q1: 1 });
    sizeTo(0);
    sees({ q1: 0 });
    sizeTo(600);
    expect(dot()).toBe(false);
  });

  it("asks again where the question is when the chat comes back to the front", () => {
    render(<Chat questions={ask("q1")} />);
    sees({ q1: 1 });
    sizeTo(0);
    sees({ q1: 0 });
    // It was out of view behind the other tab and still is, so the browser has no change to report.
    watched.clear();
    sizeTo(600);
    sees({ q1: 0 });
    expect(dot()).toBe(true);
  });

  it("does not remember where a question was when the user comes back from another chat", () => {
    const { rerender } = render(<Chat questions={ask("q1")} />);
    sees({ q1: 0 });
    rerender(<Chat questions={[]} />);
    rerender(<Chat questions={ask("q1")} />);
    expect(dot()).toBe(false);
  });
});
