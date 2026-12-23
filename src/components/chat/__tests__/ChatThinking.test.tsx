/** The agent's thinking shows inline where it happened, folded to a label, live and in a saved chat. */
import { fireEvent, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages from "../ChatMessages";
import { newTranscript, applyChatEvents, type ChatEvent } from "../../../lib/chatEvents";

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

const rows = (container: HTMLElement) => [...container.querySelectorAll<HTMLElement>("[data-cv-chat-thinking]")];

function show(events: ChatEvent[]) {
  return render(<ChatMessages transcript={applyChatEvents(newTranscript("claude"), events)} pending={null} />);
}

describe("thinking in the chat", () => {
  it("keeps a thinking row in a finished reply, in its place before the text", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
      { type: "thinking_delta", text: "Say hello back." },
      { type: "text_delta", text: "Hello." },
      { type: "turn_ended", outcome: "done" },
    ]);
    const thinking = rows(container);
    expect(thinking).toHaveLength(1);
    expect(thinking[0].textContent).toContain("Thinking");
    const agent = container.querySelector("[data-cv-chat-agent]")!;
    expect(agent.firstElementChild).toBe(thinking[0]);
  });

  it("is folded by default and opens to the full thinking text", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
      { type: "thinking_delta", text: "The user greets me. " },
      { type: "thinking_delta", text: "I should greet back." },
      { type: "text_delta", text: "Hello." },
      { type: "turn_ended", outcome: "done" },
    ]);
    const row = rows(container)[0] as HTMLDetailsElement;
    expect(row.tagName).toBe("DETAILS");
    expect(row.open).toBe(false);
    fireEvent.click(row.querySelector("summary")!);
    expect(row.open).toBe(true);
    expect(row.querySelector("[data-cv-chat-thinking-text]")?.textContent).toBe("The user greets me. I should greet back.");
  });

  it("reads the thinking text as markdown, as the reply text is", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
      { type: "thinking_delta", text: "**Greeting the user**\n\nThey said hi." },
    ]);
    const text = rows(container)[0].querySelector("[data-cv-chat-thinking-text]")!;
    expect(text.querySelector("strong")?.textContent).toBe("Greeting the user");
    expect(text.textContent).not.toContain("**");
  });

  it("shows only the label while thinking with no shared text is going on", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
    ]);
    const row = rows(container)[0];
    expect(row.dataset.cvChatThinking).toBe("live");
    expect(row.tagName).not.toBe("DETAILS");
    expect(row.textContent).toBe("Thinking");
    expect(row.querySelector("[data-cv-chat-thinking-text]")).toBeNull();
  });

  it("drops the label once thinking with no shared text is over, so a finished reply has no empty Thinking line", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
      { type: "text_delta", text: "Hello." },
      { type: "turn_ended", outcome: "done" },
    ]);
    expect(rows(container)).toEqual([]);
    expect(container.querySelector("[data-cv-chat-agent]")?.textContent).toBe("Hello.");
  });

  it("drops the label as soon as the reply moves past it, while the turn still runs", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
      { type: "text_delta", text: "Looking." },
    ]);
    expect(rows(container)).toEqual([]);
  });

  it("marks the thinking that is still going on, and only that one", () => {
    const { container } = show([
      { type: "user_message", text: "hi" },
      { type: "thinking" },
      { type: "thinking_delta", text: "first" },
      { type: "text_delta", text: "Looking." },
      { type: "thinking" },
      { type: "thinking_delta", text: "second" },
    ]);
    expect(rows(container).map((r) => r.dataset.cvChatThinking)).toEqual(["done", "live"]);
  });
});
