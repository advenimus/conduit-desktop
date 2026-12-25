/** A long reply draws only the block that changed; an earlier block still draws when it is the one that changed. */
import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages from "../ChatMessages";
import { applyChatEvents, newTranscript, withoutScreenshots, type AgentBlock, type ChatEvent, type ChatTranscript } from "../../../lib/chatEvents";
import { useOpenSessionsStore } from "../../../stores/openSessionsStore";

vi.mock("../SessionPreview", () => ({ default: () => <div /> }));

type ToolBlock = Extract<AgentBlock, { kind: "tool" }>;

const tool = (id: string, more: Partial<ToolBlock> = {}): ToolBlock => ({ kind: "tool", id, name: "terminal_execute", input: {}, status: "done", output: "ok", ...more });

/** Counts how often a block's own content is read, which is once or more each time it is drawn. */
function watch<K extends string>(field: K, value: string) {
  const reads = { count: 0 };
  const watched = Object.defineProperty({}, field, {
    enumerable: true,
    get: () => {
      reads.count += 1;
      return value;
    },
  }) as Record<K, string>;
  return { reads, watched };
}

function replying(blocks: AgentBlock[]): ChatTranscript {
  return { ...newTranscript("claude"), running: true, messages: [{ role: "agent", id: "m0", blocks }] };
}

function show(first: ChatTranscript) {
  let transcript = first;
  const view = render(<ChatMessages transcript={transcript} pending={null} />);
  const receive = (...events: ChatEvent[]) => {
    transcript = applyChatEvents(transcript, events);
    view.rerender(<ChatMessages transcript={transcript} pending={null} />);
  };
  return { ...view, receive };
}

const command = watch("command", "df -h");
const thinking = watch("text", "Which disk is full?");
const picture = watch("data", "aGk=");
const opened = watch("output", JSON.stringify({ id: "s-1" }));

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
});

describe("a word added to a reply", () => {
  it.each([
    ["tool row", command.reads, tool("t-1", { input: command.watched })],
    ["thinking", thinking.reads, Object.assign(thinking.watched, { kind: "thinking" as const })],
    ["screenshot", picture.reads, tool("t-1", { images: [Object.assign(picture.watched, { kind: "image" as const, mediaType: "image/png" as const })] })],
    ["session card", opened.reads, Object.assign(opened.watched, { kind: "tool" as const, id: "t-1", name: "connection_open_entry", input: {}, status: "done" as const })],
  ])("does not draw an earlier %s again", (_kind, reads, block) => {
    const { receive } = show(replying([block, { kind: "text", text: "All" }]));
    const drawn = reads.count;
    expect(drawn).toBeGreaterThan(0);

    receive({ type: "text_delta", text: " five" });
    receive({ type: "text_delta", text: " have room." });

    expect(screen.getByText("All five have room.")).toBeInTheDocument();
    expect(reads.count).toBe(drawn);
  });

  it("does not draw the tool row right before it again", () => {
    const { reads, watched } = watch("command", "uptime");
    const { receive } = show(replying([tool("t-1", { input: watched })]));
    const drawn = reads.count;
    receive({ type: "text_delta", text: "Up" });
    expect(screen.getByText("Up")).toBeInTheDocument();
    expect(reads.count).toBe(drawn);
  });
});

describe("an earlier block of a reply still changes", () => {
  const row = (container: HTMLElement) => container.querySelector<HTMLDetailsElement>("[data-cv-chat-tool]")!;
  const later: AgentBlock = { kind: "text", text: "Meanwhile" };

  it("when its result comes late", () => {
    const { container, receive } = show(replying([tool("t-1", { status: "running", output: undefined }), later]));
    receive({ type: "tool_result", id: "t-1", output: "12 days", isError: false });
    expect(row(container).dataset.cvChatTool).toBe("done");
    expect(row(container)).toHaveTextContent("12 days");
  });

  it("when its question is answered or goes away", () => {
    const { container, receive } = show(replying([tool("t-1", { status: "running" }), tool("t-2", { status: "running" }), later]));
    receive({ type: "question_answered", id: "t-1", choice: "once", note: null });
    receive({ type: "question_taken_down", id: "t-2", reason: "agent_stopped" });
    const [answered, takenDown] = container.querySelectorAll("[data-cv-chat-tool]");
    expect(answered).toHaveTextContent("You allowed it");
    expect(takenDown).toHaveTextContent("Did not run");
  });

  it("when its screenshot is removed from storage", () => {
    const transcript = replying([tool("t-1", { images: [{ kind: "image", mediaType: "image/png", data: "aGk=" }] }), later]);
    const { container, rerender } = show(transcript);
    expect(container.querySelector("img")).not.toBeNull();
    rerender(<ChatMessages transcript={withoutScreenshots(transcript)} pending={null} />);
    expect(container.querySelector("img")).toBeNull();
    expect(screen.getByText("Screenshot no longer kept")).toBeInTheDocument();
  });

  it("when the session on its card closes", () => {
    const session = { sessionId: "s-1", name: "hd-backup", connectionType: "ssh", vault: null, entryId: "e-1", openedBy: { kind: "external_agent" as const, name: "Claude Code" }, takenOver: false };
    useOpenSessionsStore.setState({ sessions: [session] });
    const { container } = show(replying([tool("t-1", { name: "connection_open_entry", output: JSON.stringify({ id: "s-1" }) }), later]));
    const card = () => container.querySelector<HTMLElement>("[data-cv-session-card]")!.dataset.cvSessionCard;
    expect(card()).toBe("agent");
    act(() => useOpenSessionsStore.setState({ sessions: [] }));
    expect(card()).toBe("closed");
  });

  it("only as the user left it: an open row stays open as words arrive", () => {
    const { container, receive } = show(replying([tool("t-1"), later]));
    row(container).open = true;
    receive({ type: "text_delta", text: " more" });
    expect(row(container).open).toBe(true);
  });
});

describe("the end of a reply", () => {
  const { reads, watched } = watch("command", "uptime");
  const ending = () => {
    const shown = show(replying([tool("t-1", { input: watched, output: "12 days" }), { kind: "text", text: "Up." }]));
    const row = shown.container.querySelector<HTMLDetailsElement>("[data-cv-chat-tool]")!;
    row.open = true;
    return { ...shown, row, end: () => shown.receive({ type: "turn_ended", outcome: "done" }) };
  };

  it("draws no block of it again, and a row the user opened stays open", () => {
    const { container, row, end } = ending();
    const drawn = reads.count;
    end();
    expect(screen.getByRole("button", { name: "Reply actions" })).toBeInTheDocument();
    expect(container.querySelector("[data-cv-chat-tool]")).toBe(row);
    expect(row.open).toBe(true);
    expect(reads.count).toBe(drawn);
  });

  it("keeps the text the user selected in an open row", () => {
    const { row, end } = ending();
    window.getSelection()!.selectAllChildren(row.querySelector("pre")!);
    end();
    expect(window.getSelection()!.toString()).toBe("12 days");
  });

  it("keeps the keyboard where it was in an open row", () => {
    const { row, end } = ending();
    const summary = row.querySelector("summary")!;
    summary.tabIndex = 0;
    summary.focus();
    end();
    expect(summary).toHaveFocus();
  });
});
