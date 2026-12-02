import { act, render, screen, fireEvent, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const listeners = new Map<string, (event: { payload: unknown }) => void>();
vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async (cmd: string) => (cmd === "approval_list_pending" ? [] : true)),
  listenSync: vi.fn((event: string, handler: (event: { payload: unknown }) => void) => {
    listeners.set(event, handler);
    return () => listeners.delete(event);
  }),
}));

const { invoke } = await import("../../../lib/electron");
const { default: ApprovalDialog, QUESTION_ASKED_EVENT, QUESTION_ANSWERED_EVENT } = await import("../ApprovalDialog");

const REVEAL = {
  request_id: "r1",
  kind: "always_ask",
  choices: ["once", "deny"],
  vault: { id: "/data/Work.conduit", name: "Work" },
  agent_name: "Claude Code",
  detail: {
    type: "reveal",
    secret_kind: "secret",
    target_id: "s1",
    target_name: "Local admin",
    owner_name: "web-01",
    purpose: "Read it to the user over the phone",
  },
};

function ask(question: unknown = REVEAL) {
  act(() => listeners.get(QUESTION_ASKED_EVENT)!({ payload: question }));
}

beforeEach(() => {
  listeners.clear();
  vi.mocked(invoke).mockClear();
});

describe("ApprovalDialog", () => {
  it("shows who asks for what, in which vault and why, and sends Once", async () => {
    render(<ApprovalDialog />);
    ask();
    expect(screen.getByText("Claude Code")).toBeInTheDocument();
    expect(screen.getByText("Local admin on web-01")).toBeInTheDocument();
    expect(screen.getByText("Work")).toBeInTheDocument();
    expect(screen.getByText(REVEAL.detail.purpose)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Allow once" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "r1", choice: "once" }));
    await waitFor(() => expect(screen.queryByText("Local admin on web-01")).not.toBeInTheDocument());
  });

  it("offers only Once or Deny on an always-ask question", () => {
    render(<ApprovalDialog />);
    ask();
    const buttons = screen.getAllByRole("button").map((b) => b.textContent);
    expect(buttons).toEqual(["Deny", "Allow once"]);
  });

  it("offers This asset in this chat on a normal question", async () => {
    render(<ApprovalDialog />);
    ask({ ...REVEAL, kind: "normal", choices: ["once", "asset_in_chat", "deny"] });
    fireEvent.click(screen.getByRole("button", { name: "This asset in this chat" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "r1", choice: "asset_in_chat" }));
  });

  it("sends Deny with the user's note", async () => {
    render(<ApprovalDialog />);
    ask();
    fireEvent.change(screen.getByLabelText("Note for the agent (optional)"), { target: { value: "Use the ref" } });
    fireEvent.click(screen.getByRole("button", { name: "Deny" }));
    await waitFor(() =>
      expect(invoke).toHaveBeenCalledWith("approval_respond", { request_id: "r1", choice: "deny", note: "Use the ref" }),
    );
  });

  it("never says a question times out", () => {
    render(<ApprovalDialog />);
    ask();
    expect(screen.queryByText(/minute|counts as Deny/i)).not.toBeInTheDocument();
  });

  it("closes when the question is answered elsewhere", () => {
    render(<ApprovalDialog />);
    ask();
    act(() => listeners.get(QUESTION_ANSWERED_EVENT)!({ payload: { request_id: "r1", answer: { choice: "once" } } }));
    expect(screen.queryByText("Local admin on web-01")).not.toBeInTheDocument();
  });
});
