import type { ReactElement } from "react";
import { act, cleanup, render } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { HandIcon, LockIcon } from "@conduit/design-system/icons";

const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => []),
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));

import ApprovalDialog, { QUESTION_ASKED_EVENT, type Question } from "../ApprovalDialog";
import ApprovalCard from "../../chat/ApprovalCard";
import NeedsYouView from "../../chat-list/NeedsYouView";

const ASKED: Question = {
  request_id: "q1",
  kind: "always_ask",
  choices: ["once", "deny"],
  vault: { id: "vault-a", name: "Northwind IT" },
  agent_name: "Claude",
  detail: { type: "tool_call", tool: "connection_open_entry", tool_class: "always-ask", target: "staging-02", summary: null },
};
const REVEAL: Question = { ...ASKED, detail: { type: "reveal", secret_kind: "credential", target_id: "c1", target_name: "Domain Admin", owner_name: null, purpose: "sign in" } };
const TYPED: Question = { ...ASKED, detail: { type: "type_secret", secrets: [], destination: { kind: "session", name: "web-01", connection_type: "ssh", address: null } } };

const shapeOf = (icon: ReactElement) => {
  const { container, unmount } = render(icon);
  const shape = container.querySelector("svg")!.innerHTML;
  unmount();
  return shape;
};

/** The first drawing of a question, in the window's dialog, in its chat and in the chat list. */
function signs(question: Question) {
  const read = (root: ParentNode) => {
    const mark = root.querySelector("svg")!;
    const sign = { shape: mark.innerHTML, color: mark.closest(".text-danger") ? "red" : mark.closest(".text-warning") ? "amber" : "none" };
    cleanup();
    return sign;
  };
  render(<ApprovalDialog />);
  act(() => listeners.get(QUESTION_ASKED_EVENT)!({ payload: question }));
  const dialog = read(document.querySelector('[role="dialog"]')!);
  const chat = read(render(<ApprovalCard question={question} />).container);
  const list = read(render(<NeedsYouView questions={[question]} />).container);
  return { dialog, chat, list };
}

beforeEach(() => listeners.clear());

describe("the sign of a question", () => {
  it.each([
    ["to show a secret", REVEAL, <LockIcon size={16} />],
    ["to type a secret", TYPED, <LockIcon size={16} />],
    ["to do anything else", ASKED, <HandIcon size={16} />],
  ])("%s is the same red one in the dialog, the chat and the chat list when it always asks", (_, question, icon) => {
    const sign = { shape: shapeOf(icon), color: "red" };
    expect(signs(question)).toEqual({ dialog: sign, chat: sign, list: sign });
  });

  it("is amber when an approval mode decided to ask", () => {
    const sign = { shape: shapeOf(<HandIcon size={16} />), color: "amber" };
    expect(signs({ ...ASKED, kind: "normal" })).toEqual({ dialog: sign, chat: sign, list: sign });
  });
});
