import { afterEach, describe, expect, it } from "vitest";
import { useChatListStore, type ChatListItem } from "../../stores/chatListStore";
import type { Question } from "../../components/ai/ApprovalQuestionBody";
import { askerLabel, noticeWanted, quickAnswers, waitingChatIds } from "../needsYou";

const VAULT = { id: "v1", name: "Northwind IT" };
const RUN = { type: "tool_call", tool: "terminal_execute", tool_class: "act", target: "web-01", summary: "df -h" } as const;

function question(more: Partial<Question> = {}): Question {
  return { request_id: "q1", kind: "normal", choices: ["once", "asset_in_chat", "deny"], vault: VAULT, agent_name: "Claude", detail: RUN, chat: { id: "c1", name: "Check the disks" }, ...more };
}

describe("the chats that need the user", () => {
  it("are the chats with a waiting question, each once", () => {
    const ids = waitingChatIds([question(), question({ request_id: "q2" }), question({ request_id: "q3", chat: { id: "c2", name: "Other" } }), question({ request_id: "q4", chat: null })]);
    expect([...ids].sort()).toEqual(["c1", "c2"]);
  });
});

const listed = (chatId: string, title: string): ChatListItem => ({ chatId, provider: "claude", title, createdAt: 1, updatedAt: 1, pinned: false, archived: false, live: true, running: false, paused: false });

describe("who asks", () => {
  afterEach(() => useChatListStore.setState({ items: [] }));

  it("is the chat by its name", () => {
    expect(askerLabel(question())).toBe("Check the disks");
  });

  it("is the chat by the name it has now, when the list holds it: a made name or a rename shows", () => {
    useChatListStore.setState({ items: [listed("c1", "Disk space on the file servers")] });
    expect(askerLabel(question())).toBe("Disk space on the file servers");
  });

  it("is an external agent's own name, marked self-declared", () => {
    expect(askerLabel(question({ chat: null, agent_name: "some program", self_declared: true }))).toBe("some program (self-declared)");
  });

  it("shows letters an external agent hid in its name", () => {
    expect(askerLabel(question({ chat: null, agent_name: "Claude\u202E Code", self_declared: true }))).toBe("Claude\\u202E Code (self-declared)");
  });

  it("is a terminal chat by the name Conduit gave it", () => {
    expect(askerLabel(question({ chat: null, agent_name: "Claude Code in a terminal", self_declared: false }))).toBe("Claude Code in a terminal");
  });

  it("is an unnamed external agent", () => {
    expect(askerLabel(question({ chat: null, agent_name: null, self_declared: true }))).toBe("An external agent");
  });
});

describe("answering outside the chat", () => {
  it("offers Once and Deny for a normal question", () => {
    expect(quickAnswers(question())).toBe(true);
    expect(quickAnswers(question({ chat: null, choices: ["once", "deny"] }))).toBe(true);
  });

  it("never offers them for an always-ask question", () => {
    expect(quickAnswers(question({ kind: "always_ask", choices: ["once", "deny"] }))).toBe(false);
  });
});

describe("an in-app notice for a new question", () => {
  it("shows when the asking chat is not the one on screen", () => {
    expect(noticeWanted(question(), null)).toBe(true);
    expect(noticeWanted(question(), "c2")).toBe(true);
  });

  it("does not show when the asking chat is on screen, where its card already shows", () => {
    expect(noticeWanted(question(), "c1")).toBe(false);
  });

  it("does not show for a question with no chat, which pops up over the window", () => {
    expect(noticeWanted(question({ chat: null }), null)).toBe(false);
  });
});
