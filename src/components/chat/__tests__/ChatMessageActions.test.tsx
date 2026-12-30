/** The "..." under your messages and finished replies, the right-click menu, code Copy, and the one-time rewind tip. */
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import ChatMessages, { type ChatRewindActions } from "../ChatMessages";
import TextBlock from "../../ai/blocks/TextBlock";
import { toast } from "../../common/Toast";
import { newTranscript, applyChatEvents, type ChatEvent } from "../../../lib/chatEvents";
import { REWIND_TIP } from "../RewindTip";

const writeText = vi.fn(async (_text: string) => undefined);

beforeEach(() => {
  Element.prototype.scrollIntoView = vi.fn();
  window.localStorage.clear();
  writeText.mockReset();
  writeText.mockResolvedValue(undefined);
  Object.defineProperty(navigator, "clipboard", { value: { writeText }, configurable: true });
  vi.restoreAllMocks();
});

const TURN: ChatEvent[] = [
  { type: "user_message", id: "u1", text: "Patch hd-dc01." },
  { type: "text_delta", text: "**Patched.** Run:\n\n```sh\nsudo reboot\n```\n" },
  { type: "turn_ended", outcome: "done" },
];

const actions = (over: Partial<ChatRewindActions> = {}): ChatRewindActions => ({ busy: false, onRewind: vi.fn(), onSwitchBack: vi.fn(), ...over });

function show(events: ChatEvent[], rewind?: ChatRewindActions, running = false) {
  const transcript = { ...applyChatEvents(newTranscript("claude"), events), running };
  return render(<ChatMessages transcript={transcript} pending={null} actions={rewind} />);
}

describe("the menu under your message", () => {
  it("is a visible ... button, and the hover icons beside the bubble are gone", () => {
    show(TURN, actions());
    expect(screen.getByRole("button", { name: "Message actions" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Copy message" })).toBeNull();
    expect(screen.queryByRole("button", { name: "Rewind to here" })).toBeNull();
  });

  it("holds Copy and Rewind to here", () => {
    const rewind = actions();
    show(TURN, rewind);
    fireEvent.click(screen.getByRole("button", { name: "Message actions" }));
    const menu = screen.getByRole("menu", { name: "Message actions" });
    expect(menu.querySelectorAll("[role=menuitem]")).toHaveLength(2);
    fireEvent.click(screen.getByRole("menuitem", { name: "Rewind to here" }));
    expect(rewind.onRewind).toHaveBeenCalledWith("u1", "Patch hd-dc01.");
  });

  it("copies the message and says so", async () => {
    const success = vi.spyOn(toast, "success");
    show(TURN, actions());
    fireEvent.click(screen.getByRole("button", { name: "Message actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("Patch hd-dc01."));
    await waitFor(() => expect(success).toHaveBeenCalledWith("Message copied"));
  });

  it("opens on right-click on the bubble", () => {
    show(TURN, actions());
    fireEvent.contextMenu(document.querySelector("[data-cv-chat-user]")!, { clientX: 40, clientY: 50 });
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
    expect(screen.getByRole("menuitem", { name: "Rewind to here" })).toBeInTheDocument();
  });

  it("shows Rewind off with the reason while a reply is running", () => {
    show([...TURN, { type: "user_message", id: "u2", text: "And the backup box?" }], actions({ busy: true }), true);
    fireEvent.click(screen.getAllByRole("button", { name: "Message actions" })[1]);
    const item = screen.getByRole("menuitem", { name: "Rewind to here" });
    expect(item).toBeDisabled();
    expect(item).toHaveAttribute("title", "Wait for the reply to finish");
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeEnabled();
  });

  it("shows Rewind off with the reason in a chat that no longer runs here, Copy still on", () => {
    show(TURN, actions({ ended: true }));
    fireEvent.click(screen.getByRole("button", { name: "Message actions" }));
    const item = screen.getByRole("menuitem", { name: "Rewind to here" });
    expect(item).toBeDisabled();
    expect(item).toHaveAttribute("title", "This chat no longer runs here, so it can't go back.");
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeEnabled();
  });

  it("has only Copy where there is no chat to rewind", () => {
    show(TURN);
    fireEvent.click(screen.getByRole("button", { name: "Message actions" }));
    expect(screen.queryByRole("menuitem", { name: "Rewind to here" })).toBeNull();
    expect(screen.getByRole("menuitem", { name: "Copy" })).toBeInTheDocument();
  });
});

describe("the menu at the end of a reply", () => {
  it("copies the reply as markdown", async () => {
    show(TURN, actions());
    fireEvent.click(screen.getByRole("button", { name: "Reply actions" }));
    fireEvent.click(screen.getByRole("menuitem", { name: "Copy reply" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("**Patched.** Run:\n\n```sh\nsudo reboot\n```\n"));
  });

  it("sits beside the column, in the space the transcript keeps there, so every row and card ends on the column's own edge", () => {
    show(TURN);
    const button = screen.getByRole("button", { name: "Reply actions" });
    const menu = button.closest("[data-cv-message-menu]")!;
    const transcript = document.querySelector("[data-cv-chat-transcript]")!;
    expect(button.className.split(" ")).toEqual(expect.arrayContaining(["absolute", "-top-0.5", "-right-6"]));
    expect(menu.parentElement).toBe(transcript);
    // As wide as the button: narrower, and the chat would scroll sideways.
    expect(transcript.className.split(" ")).toContain("p-6");
    expect(transcript.className).not.toMatch(/\*:pr-/);
  });

  it("stands level with the first line, also when that is a folded row, whose words start lower", () => {
    const call: ChatEvent[] = [
      { type: "tool_call", id: "t1", name: "terminal_execute", input: { command: "uptime" } },
      { type: "tool_result", id: "t1", output: "up 8 days", isError: false },
    ];
    const [asked, ...reply] = TURN;
    const looks = (events: ChatEvent[]) => {
      const view = show(events);
      const classes = screen.getByRole("button", { name: "Reply actions" }).className.split(" ");
      view.unmount();
      return classes.filter((c) => /top-/.test(c));
    };
    expect(looks(TURN)).toEqual(["-top-0.5"]);
    expect(looks([asked, ...call, ...reply])).toEqual(["top-0.5"]);
    expect(looks([asked, { type: "thinking" }, { type: "thinking_delta", text: "Read the log." }, ...reply])).toEqual(["top-0.5"]);
    // Thinking without words is not drawn, so the text is the first line.
    expect(looks([asked, { type: "thinking" }, ...reply])).toEqual(["-top-0.5"]);
  });

  it("opens on right-click on the reply", () => {
    show(TURN, actions());
    fireEvent.contextMenu(document.querySelector("[data-cv-chat-agent]")!);
    expect(screen.getByRole("menuitem", { name: "Copy reply" })).toBeInTheDocument();
  });

  it("waits until the reply is done", () => {
    show(TURN.slice(0, 2), actions({ busy: true }), true);
    const reply = document.querySelector("[data-cv-chat-agent]")!;
    expect(screen.queryByRole("button", { name: "Reply actions" })).toBeNull();
    expect(reply.closest("[data-cv-message-menu]")).toBeNull();
    const leftToTheBrowser = fireEvent.contextMenu(reply);
    expect(leftToTheBrowser).toBe(true);
    expect(screen.queryByRole("menu")).toBeNull();
  });

  it("is there in a chat that no longer runs here", () => {
    show(TURN, actions({ ended: true }));
    expect(screen.getByRole("button", { name: "Reply actions" })).toBeInTheDocument();
  });
});

describe("Copy on a code block", () => {
  it("puts the code on the clipboard and says so", async () => {
    const success = vi.spyOn(toast, "success");
    render(<TextBlock content={"Run:\n\n```sh\nsudo reboot\n```\n"} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(writeText).toHaveBeenCalledWith("sudo reboot"));
    await waitFor(() => expect(success).toHaveBeenCalledWith("Code copied"));
  });

  it("gives each block its own button and none to inline code", () => {
    render(<TextBlock content={"Use `npm test`.\n\n```\na\n```\n\n```\nb\n```\n"} />);
    expect(screen.getAllByRole("button", { name: "Copy code" })).toHaveLength(2);
  });

  it("keeps Copy in a header row above the code, with the language on the left", () => {
    render(<TextBlock content={"```bash\nuptime\n```\n\n```\nplain\n```\n"} />);
    const blocks = document.querySelectorAll("[data-cv-code-block]");
    expect(blocks).toHaveLength(2);
    const [withLang, plain] = Array.from(blocks);
    const header = withLang.querySelector("[data-cv-code-header]")!;
    expect(header).toHaveTextContent("bash");
    expect(header.querySelector("button[aria-label='Copy code']")).not.toBeNull();
    expect(withLang.querySelector("pre button")).toBeNull();
    expect(header.compareDocumentPosition(withLang.querySelector("pre")!) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(plain.querySelector("[data-cv-code-header]")).toHaveTextContent("Code");
  });

  it("holds one code element, so the prose look for code in a sentence never reaches the block", () => {
    render(<TextBlock content={"```sh\nuptime\n```\n"} />);
    const block = document.querySelector("[data-cv-code-block]")!;
    expect(block.querySelectorAll("code")).toHaveLength(1);
    expect(block.querySelector("pre > code")).toHaveClass("language-sh");
  });

  it("select all inside a block takes its code alone", () => {
    render(<TextBlock content={"Before.\n\n```sh\nuptime\n```\n\nAfter."} />);
    const pre = document.querySelector("[data-cv-code-block] pre")!;
    expect(fireEvent.keyDown(pre, { key: "a", metaKey: true })).toBe(false);
    expect(window.getSelection()?.toString().trim()).toBe("uptime");
  });

  it("shows the error toast when the clipboard can't be reached", async () => {
    writeText.mockRejectedValue(new Error("denied"));
    const error = vi.spyOn(toast, "error");
    render(<TextBlock content={"```\na\n```\n"} />);
    fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
    await waitFor(() => expect(error).toHaveBeenCalledWith("Could not copy the code", "Conduit could not reach the clipboard."));
  });
});

describe("the one-time rewind tip", () => {
  it("shows once a message can be rewound, and stays gone after it is closed", () => {
    const first = show(TURN, actions());
    expect(screen.getByText(REWIND_TIP)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Close tip" }));
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
    first.unmount();
    show(TURN, actions());
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
  });

  it("stays away when nothing can be rewound", () => {
    show(TURN);
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
  });

  it("stays away in a chat that no longer runs here", () => {
    show(TURN, actions({ ended: true }));
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
  });

  it("stays away in a chat already rewound, whose marker says it", () => {
    show([...TURN, { type: "user_message", id: "u2", text: "And the backup box?" }, { type: "rewound", id: "part-1", messageId: "u2", at: 0 }], actions());
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
  });

  it("stays away until the chat has a message of yours", () => {
    show([], actions());
    expect(screen.queryByText(REWIND_TIP)).toBeNull();
  });
});
