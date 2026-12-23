import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import WaitingCount from "../WaitingCount";
import { useNeedsYouStore } from "../../../stores/needsYouStore";
import type { Question } from "../../ai/ApprovalDialog";

const question = (id: string) => ({ request_id: id }) as unknown as Question;

beforeEach(() => useNeedsYouStore.setState({ questions: [] }));

describe("the waiting count", () => {
  it("shows nothing while no question waits", () => {
    const { container } = render(<WaitingCount />);
    expect(container.firstChild).toBeNull();
  });

  it("shows how many questions wait and follows the queue", () => {
    const { container } = render(<WaitingCount />);
    act(() => useNeedsYouStore.setState({ questions: [question("a"), question("b")] }));
    expect(screen.getByText("2")).toBeInTheDocument();
    expect(container.querySelector("[data-cv-waiting-count]")?.getAttribute("data-cv-waiting-count")).toBe("2");
    expect(container.querySelector("[data-cv-waiting-count]")).toHaveClass("bg-warning-bg", "text-warning");
    act(() => useNeedsYouStore.setState({ questions: [] }));
    expect(container.firstChild).toBeNull();
  });

  it("shows 9+ for ten or more", () => {
    useNeedsYouStore.setState({ questions: Array.from({ length: 12 }, (_, i) => question(String(i))) });
    render(<WaitingCount />);
    expect(screen.getByText("9+")).toBeInTheDocument();
  });
});
