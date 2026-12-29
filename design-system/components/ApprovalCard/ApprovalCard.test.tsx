import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it } from "vitest";
import { ApprovalCard, Button } from "../..";
import { ownFocusLook, pageFocusLook } from "../../test/focusRing";

afterEach(cleanup);

describe("ApprovalCard", () => {
  it("is a group with the question as its heading, and passes hooks and labels on", () => {
    render(<ApprovalCard aria-label="Approval request" data-cv-chat-question="q1" title="Run a command?" meta="Waiting for your OK" />);
    const card = screen.getByRole("group", { name: "Approval request" });
    expect(card).toHaveAttribute("data-cv-chat-question", "q1");
    expect(within(card).getByRole("heading", { level: 3 })).toHaveTextContent("Run a command?");
    expect(within(card).getByRole("heading", { level: 3 })).not.toHaveTextContent("Waiting for your OK");
    expect(card).toHaveTextContent("Waiting for your OK");
  });

  it("shows the words, the code, where, why, the answers and what went wrong, in that order", () => {
    const { container } = render(
      <ApprovalCard
        title="Run a command?"
        code="systemctl restart nginx"
        codeNote="This is long."
        facts={[{ label: "Asset", value: "web-01" }]}
        reason="Changes need your OK."
        actions={<Button size="sm">Allow once</Button>}
        error="Could not send your answer"
      >
        <p>Claude wants to restart a service.</p>
      </ApprovalCard>,
    );
    expect(container.querySelector("[data-tray-sheet]")?.textContent).toBe(
      ["Claude wants to restart a service.", "systemctl restart nginx", "This is long.", "Asset", "web-01", "Changes need your OK.", "Allow once", "Could not send your answer"].join(""),
    );
    expect(screen.getByRole("term")).toHaveTextContent("Asset");
    expect(screen.getByRole("definition")).toHaveTextContent("web-01");
    expect(container.querySelector("[data-cv-error]")).toHaveTextContent("Could not send your answer");
  });

  it("long code can be reached and scrolled with the keyboard", () => {
    render(<ApprovalCard title="Run a command?" code={"a\n".repeat(40)} />);
    const code = screen.getByRole("group", { name: "What it would do" });
    expect(code).toHaveAttribute("tabindex", "0");
    expect(code.classList).toContain("overflow-y-auto");
    expect(ownFocusLook(code)).toBe("inside");
    expect(pageFocusLook(code)).toBe("inside");
  });

  it("shows a ring of its own when the app gives it the keyboard", () => {
    render(<ApprovalCard aria-label="Approval request" tabIndex={-1} className="mt-2" title="Run a command?" />);
    const card = screen.getByRole("group", { name: "Approval request" });
    expect(ownFocusLook(card)).toBe("outside");
    expect(card).toHaveClass("mt-2");
  });

  it("the mark is a hand in the waiting color, red when it always asks", () => {
    const { container, rerender } = render(<ApprovalCard title="Run a command?" />);
    expect(container.querySelector("svg")).toHaveClass("text-warning");
    rerender(<ApprovalCard title="Show a secret to an agent?" icon="lock" tone="danger" />);
    expect(container.querySelector("svg")).toHaveClass("text-danger");
  });
});
