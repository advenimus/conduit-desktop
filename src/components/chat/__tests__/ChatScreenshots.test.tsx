/** A screenshot an agent took shows in the chat under its tool call; one removed after 30 days shows a placeholder. */
import { fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages from "../ChatMessages";
import { SCREENSHOTS_NOTICE } from "../ChatScreenshots";
import { applyChatEvents, newTranscript, type ChatImage } from "../../../lib/chatEvents";

vi.mock("../SessionPreview", () => ({ default: () => <div /> }));

const picture: ChatImage = { kind: "image", mediaType: "image/jpeg", data: "AAAA" };

function chatWith(images: ChatImage[]) {
  return applyChatEvents(newTranscript("claude"), [
    { type: "user_message", text: "Show me the desktop" },
    { type: "tool_call", id: "t-1", name: "mcp__conduit__rdp_screenshot", input: { session_id: "s-1" } },
    { type: "tool_result", id: "t-1", output: '{"width":1024}', isError: false, images },
    { type: "text_delta", text: "Here it is." },
  ]);
}

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
});

describe("screenshots in the chat", () => {
  it("shows the picture under its tool call", () => {
    const { container } = render(<ChatMessages transcript={chatWith([picture])} pending={null} />);
    const img = container.querySelector("[data-cv-chat-screenshot] img") as HTMLImageElement;
    expect(img.getAttribute("src")).toBe("data:image/jpeg;base64,AAAA");
    expect(img.getAttribute("alt")).toBe("Screenshot from rdp_screenshot");
  });

  it("shows a screenshot dropped after 30 days, or no longer kept, as a placeholder", () => {
    const { container } = render(
      <ChatMessages transcript={chatWith([{ kind: "removed", reason: "expired" }, { kind: "removed", reason: "gone" }])} pending={null} />,
    );
    expect(container.querySelector("[data-cv-chat-screenshot] img")).toBeNull();
    expect(screen.getByText("Screenshot removed after 30 days")).toBeTruthy();
    expect(screen.getByText("Screenshot no longer kept")).toBeTruthy();
  });

  it("tells the user once that screenshots are kept for 30 days and can show secrets", () => {
    const first = render(<ChatMessages transcript={chatWith([picture, picture])} pending={null} />);
    expect(screen.getAllByText(SCREENSHOTS_NOTICE)).toHaveLength(1);
    expect(SCREENSHOTS_NOTICE).toBe(
      "Screenshots are kept encrypted on this computer for 30 days. They can show anything that was on screen, including secrets.",
    );
    fireEvent.click(screen.getByRole("button", { name: "Got it" }));
    expect(screen.queryByText(SCREENSHOTS_NOTICE)).toBeNull();
    first.unmount();
    render(<ChatMessages transcript={chatWith([picture])} pending={null} />);
    expect(screen.queryByText(SCREENSHOTS_NOTICE)).toBeNull();
  });

  it("says nothing about screenshots in a chat that has none", () => {
    render(<ChatMessages transcript={chatWith([])} pending={null} />);
    expect(screen.queryByText(SCREENSHOTS_NOTICE)).toBeNull();
  });
});
