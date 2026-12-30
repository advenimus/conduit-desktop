import { describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render, screen } from "@testing-library/react";

vi.mock("../../markdown/MarkdownRenderer", () => ({
  default: ({ content, lineBreaks }: { content: string; lineBreaks?: boolean }) => (
    <pre data-testid="md" data-line-breaks={lineBreaks ? "on" : "off"}>
      {content}
    </pre>
  ),
}));

const { useEntryStore } = await import("../../../stores/entryStore");
const { useVaultStore } = await import("../../../stores/vaultStore");
const { default: DocumentView } = await import("../DocumentView");
const { IconSlot } = await import("@conduit/design-system");

const KB = { v: 1, scope: "asset", summary: "", pinned: false, status: "active", author: { kind: "agent", name: "Claude Code" } };

function show(content: string, kb?: Record<string, unknown>) {
  const entry = { id: "d1", name: "Runbook", entry_type: "document", folder_id: null, parent_entry_id: null, updated_at: new Date().toISOString(), config: kb ? { content, kb } : { content } };
  useEntryStore.setState({ entries: kb ? [] : [entry], hiddenEntries: kb ? [entry] : [], folders: [] } as never);
  render(<DocumentView entryId="d1" isActive />);
  return screen.getByTestId("md");
}

describe("DocumentView", () => {
  it("drops a first heading that only repeats the title in the header", () => {
    expect(show("# Runbook\n\nRestart nginx first.").textContent).toBe("Restart nginx first.");
  });

  it("keeps a first heading that says something else", () => {
    expect(show("# Before you start\nRestart nginx first.").textContent).toBe("# Before you start\nRestart nginx first.");
  });

  it("renders a facts article's single newlines as line breaks, and a procedure's as Markdown does", () => {
    expect(show("Local admin: admin\nSSH key: deploy@web-01", { ...KB, kind: "facts" })).toHaveAttribute("data-line-breaks", "on");
  });

  it("keeps Markdown's joined lines for other kinds and plain documents", () => {
    expect(show("Step one\nStep two", { ...KB, kind: "procedure" })).toHaveAttribute("data-line-breaks", "off");
  });

  it("shows the kind as text in the meta line and makes Edit secondary while the review banner's Review is the primary", () => {
    show("Local admin: admin", { ...KB, kind: "facts", last_editor: { kind: "agent", name: "Claude Code", at: new Date().toISOString() } });
    expect(screen.queryByRole("combobox", { name: "Kind" })).toBeNull();
    expect(document.querySelector("[data-cv-kb-meta]")?.textContent).toContain("Knowledge · Facts · Claude Code");
    expect(screen.getByText(/Claude Code edited this just now/)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Edit" }).className).not.toContain("bg-btn-primary");
    expect(screen.getByRole("button", { name: "Review" }).className).toContain("bg-btn-primary");
  });

  it("heads an article with its kind's drawing in quiet ink, as its row does, and a plain document with its entry's chip", () => {
    const drawing = (icon: "database" | "fileText") => render(<IconSlot icon={icon} />).container.querySelector("svg")!.innerHTML;
    const [facts, doc] = [drawing("database"), drawing("fileText")];
    expect(facts).not.toBe(doc);
    const mark = () => screen.getByText("Runbook", { selector: "span" }).parentElement!.querySelector("svg")!;
    show("Local admin: admin", { ...KB, kind: "facts", reviewed_at: new Date().toISOString() });
    expect(mark().innerHTML).toBe(facts);
    expect(mark()).toHaveClass("text-ink-muted");
    cleanup();
    show("Restart nginx first.");
    expect(mark().innerHTML).toBe(doc);
    expect(mark()).toHaveClass("text-entry-document");
  });

  it("changes the kind from the More menu", () => {
    show("Local admin: admin", { ...KB, kind: "facts", reviewed_at: new Date().toISOString() });
    expect(screen.getByRole("button", { name: "Edit" }).className).toContain("bg-btn-primary");
    fireEvent.click(screen.getByRole("button", { name: "More" }));
    expect(screen.getByRole("menuitemradio", { name: "Facts" })).toHaveAttribute("aria-checked", "true");
    expect(screen.getByRole("menuitemradio", { name: "Contact" })).toHaveAttribute("aria-checked", "false");
  });

  it("draws the text's box with the field's focus, frames the preview and keeps the formatting bar on one row", () => {
    show("Local admin: admin", { ...KB, kind: "facts", reviewed_at: new Date().toISOString() });
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    const textarea = screen.getByRole("textbox", { name: "Article text" });
    expect(textarea).toHaveClass("font-mono", "resize-none");
    const box = textarea.parentElement!;
    expect(box.className).toContain("has-[textarea:focus]:border-focus");
    expect(box.className).toContain("forced-colors:has-[textarea:focus]:outline-2");
    expect(box.parentElement!.className).toContain("flex-col");
    expect(box.parentElement!.className).toContain("@xl:flex-row");
    expect(document.querySelector("[data-cv-doc-preview]")?.className).toContain("border-sheet-line");
    const bar = screen.getByRole("button", { name: "Bold" }).parentElement!.parentElement!;
    expect(bar.className).toContain("flex-nowrap");
    expect(screen.getByRole("button", { name: "Table" }).parentElement!.className).toContain("hidden @min-[26rem]:flex");
    expect(screen.getByRole("button", { name: "More formatting" })).toBeInTheDocument();
  });
});

describe("DocumentView of a vault that is not in front", () => {
  const doc = (content: string) => ({ id: "d1", name: "Runbook", entry_type: "document", folder_id: null, parent_entry_id: null, updated_at: new Date().toISOString(), config: { content } });
  const vaultView = (id: string, name: string) => ({ id, kind: "personal", name: null, teamId: null, path: `/v/${name}.conduit`, displayName: name, unlocked: true, lockedReason: null });

  function inFront(front: "L-work" | "L-lab") {
    const lab = { entries: [doc("Lab steps")], hiddenEntries: [], folders: [] };
    const work = { entries: [], hiddenEntries: [], folders: [] };
    const [shown, byVault] = front === "L-lab" ? [lab, { "L-work": work }] : [work, { "L-lab": lab }];
    useEntryStore.setState({ ...shown, byVault, shownVaultId: front } as never);
    useVaultStore.setState({ activeVaultId: front, openVaults: [vaultView("L-work", "Work"), vaultView("L-lab", "Lab")] } as never);
  }

  it("reads its own vault's copy and asks to switch while another vault is in front", () => {
    inFront("L-work");
    render(<DocumentView entryId="d1" vaultId="L-lab" isActive />);
    expect(screen.getByText("Runbook is in Lab")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Switch to Lab" })).toBeInTheDocument();
    expect(screen.queryByText("Document not found")).toBeNull();
  });

  it("saves into its own vault", async () => {
    inFront("L-lab");
    const updateEntry = vi.fn(async () => null);
    useEntryStore.setState({ updateEntry } as never);
    render(<DocumentView entryId="d1" vaultId="L-lab" isActive />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Article text" }), { target: { value: "New steps" } });
    fireEvent.click(screen.getByRole("button", { name: "Save" }));
    await vi.waitFor(() => expect(updateEntry).toHaveBeenCalledWith("d1", { config: { content: "New steps" } }, "L-lab"));
  });

  it("drops an unsaved draft when its article can no longer be read, as when its vault locks, and opens with the saved text after", () => {
    const entry = { id: "d1", name: "Runbook", entry_type: "document", folder_id: null, parent_entry_id: null, updated_at: new Date().toISOString(), config: { content: "Restart nginx first." } };
    useEntryStore.setState({ entries: [entry], hiddenEntries: [], folders: [], byVault: {}, shownVaultId: null } as never);
    render(<DocumentView entryId="d1" isActive />);
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox"), { target: { value: "fake-draft-before-lock" } });
    act(() => useEntryStore.setState({ entries: [], hiddenEntries: [] } as never));
    act(() => useEntryStore.setState({ entries: [entry] } as never));
    expect(screen.queryByRole("textbox")).toBeNull();
    expect(screen.getByTestId("md").textContent).toBe("Restart nginx first.");
  });
});
