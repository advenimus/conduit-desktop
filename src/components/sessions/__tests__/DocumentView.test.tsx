import { describe, expect, it, vi } from "vitest";
import { render, screen } from "@testing-library/react";

vi.mock("../../markdown/MarkdownRenderer", () => ({ default: ({ content }: { content: string }) => <pre data-testid="md">{content}</pre> }));

const { useEntryStore } = await import("../../../stores/entryStore");
const { default: DocumentView } = await import("../DocumentView");

function show(content: string) {
  useEntryStore.setState({
    entries: [{ id: "d1", name: "Runbook", entry_type: "document", folder_id: null, config: { content } }],
    hiddenEntries: [],
  } as never);
  render(<DocumentView entryId="d1" isActive />);
  return screen.getByTestId("md").textContent;
}

describe("DocumentView", () => {
  it("drops a first heading that only repeats the title in the header", () => {
    expect(show("# Runbook\n\nRestart nginx first.")).toBe("Restart nginx first.");
  });

  it("keeps a first heading that says something else", () => {
    expect(show("# Before you start\nRestart nginx first.")).toBe("# Before you start\nRestart nginx first.");
  });
});
