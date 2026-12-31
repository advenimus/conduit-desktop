import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatScreenshotsSetting from "../ChatScreenshotsSetting";
import { useChatStore } from "../../../../stores/chatStore";
import { applyChatEvents, newTranscript } from "../../../../lib/chatEvents";

const invoke = vi.fn();
vi.mock("../../../../lib/electron", () => ({ invoke: (...args: unknown[]) => invoke(...args) }));
const toast = { success: vi.fn(), error: vi.fn() };
vi.mock("../../../common/Toast", () => ({ toast: { success: (m: string) => toast.success(m), error: (m: string) => toast.error(m) } }));

let count = 3;

beforeEach(() => {
  count = 3;
  invoke.mockReset();
  toast.success.mockReset();
  toast.error.mockReset();
  invoke.mockImplementation(async (cmd: string) => {
    if (cmd === "chat_screenshots_count") return { count };
    if (cmd === "chat_screenshots_delete") {
      const deleted = count;
      count = 0;
      return { deleted };
    }
    return null;
  });
});

describe("saved chat screenshots in Settings", () => {
  it("says plainly what saved screenshots are and can show, and how many there are", async () => {
    render(<ChatScreenshotsSetting />);
    expect(
      screen.getByText(
        "Conduit keeps its copy encrypted for 30 days. Claude Code and Codex keep the screenshots in their own chat history, which Conduit leaves alone.",
      ),
    ).toBeTruthy();
    expect(await screen.findByText("3 screenshots saved")).toBeTruthy();
  });

  it("keeps the count and the button together in the row the live tests read", async () => {
    render(<ChatScreenshotsSetting />);
    const line = await screen.findByText("3 screenshots saved");
    const row = document.querySelector("[data-cv-chat-screenshots-setting]")!;
    expect(row).toContainElement(line);
    expect(row).toContainElement(screen.getByRole("button", { name: "Delete screenshots now" }));
  });

  it("deletes every saved screenshot after a confirm, and the open chat shows them as removed", async () => {
    useChatStore.setState({
      transcript: applyChatEvents(newTranscript("claude"), [
        { type: "tool_call", id: "t-1", name: "rdp_screenshot", input: {} },
        { type: "tool_result", id: "t-1", output: "", isError: false, images: [{ kind: "image", mediaType: "image/png", data: "AAAA" }] },
      ]),
    });
    render(<ChatScreenshotsSetting />);
    await screen.findByText("3 screenshots saved");
    fireEvent.click(screen.getByRole("button", { name: "Delete screenshots now" }));
    expect(invoke).not.toHaveBeenCalledWith("chat_screenshots_delete");
    expect(
      screen.getByText(
        "Conduit's copy of every screenshot in your chats on this computer is deleted. The chats stay. Claude Code and Codex keep the screenshots in their own chat history.",
      ),
    ).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deleted 3 screenshots"));
    expect(await screen.findByText("No screenshots saved")).toBeTruthy();
    const agent = useChatStore.getState().transcript.messages[0];
    expect(agent.role === "agent" && agent.blocks[0].kind === "tool" && agent.blocks[0].images).toEqual([{ kind: "removed", reason: "gone" }]);
  });

  it("shows the screenshots as removed in running chats out of sight too", async () => {
    const withPicture = applyChatEvents(newTranscript("claude"), [
      { type: "tool_call", id: "t-1", name: "rdp_screenshot", input: {} },
      { type: "tool_result", id: "t-1", output: "", isError: false, images: [{ kind: "image", mediaType: "image/png", data: "AAAA" }] },
    ]);
    useChatStore.setState({ chatId: "shown", transcript: withPicture, parked: { other: { transcript: withPicture, pending: null, sendError: null } } });
    render(<ChatScreenshotsSetting />);
    await screen.findByText("3 screenshots saved");
    fireEvent.click(screen.getByRole("button", { name: "Delete screenshots now" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.success).toHaveBeenCalledWith("Deleted 3 screenshots"));
    await useChatStore.getState().openChat("other");
    const agent = useChatStore.getState().transcript.messages[0];
    expect(agent.role === "agent" && agent.blocks[0].kind === "tool" && agent.blocks[0].images).toEqual([{ kind: "removed", reason: "gone" }]);
  });

  it("says when the screenshots could not be deleted", async () => {
    invoke.mockImplementation(async (cmd: string) => {
      if (cmd === "chat_screenshots_delete") throw new Error("disk");
      return { count: 1 };
    });
    render(<ChatScreenshotsSetting />);
    await screen.findByText("1 screenshot saved");
    fireEvent.click(screen.getByRole("button", { name: "Delete screenshots now" }));
    fireEvent.click(screen.getByRole("button", { name: "Delete" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Could not delete the screenshots"));
  });
});
