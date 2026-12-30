import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => ({})),
  listenSync: vi.fn(() => () => undefined),
}));

const { useEntryStore } = await import("../../../stores/entryStore");
const { useSessionStore } = await import("../../../stores/sessionStore");
const { useVaultStore } = await import("../../../stores/vaultStore");
const { useArticleTabsStore, articleTabKey } = await import("../../../stores/articleTabsStore");
const { invoke } = await import("../../../lib/electron");
const { default: KnowledgePanel } = await import("../KnowledgePanel");
const { default: EntrySidePanel } = await import("../EntrySidePanel");
const { default: VaultKnowledgeView } = await import("../VaultKnowledgeView");
const { default: ReviewChangesDialog } = await import("../ReviewChangesDialog");
const { default: ArticleRow } = await import("../ArticleRow");
const { lineDiff } = await import("../lineDiff");
const { withoutRepeatedTitle } = await import("../kbUi");

const base = {
  folder_id: null, parent_entry_id: null, sort_order: 0, host: null, port: null, credential_id: null, username: null,
  domain: null, icon: null, color: null, tags: [] as string[], is_favorite: false, notes: null, credential_type: null,
  created_at: "2026-10-01T00:00:00.000Z", updated_at: new Date().toISOString(),
};
const T1 = "2026-10-05T00:00:00.000Z";
const T2 = "2026-10-06T00:00:00.000Z";
const kb = (scope: string, kind: string, extra: Record<string, unknown> = {}) => ({
  v: 1, scope, kind, summary: `${kind} summary`, pinned: false, status: "active", author: { kind: "user" }, ...extra,
});
const article = (id: string, name: string, config: Record<string, unknown>, place: Record<string, unknown>) =>
  ({ ...base, id, name, entry_type: "document", config, ...place });

const asset = { ...base, id: "a1", name: "web-01", entry_type: "ssh", folder_id: "f1", tags: ["linux"], config: {} };
const overview = article("k1", "Overview", { content: "# web-01\nNginx front end", kb: kb("asset", "overview", { pinned: true }) }, { parent_entry_id: "a1" });
const steps = article("k2", "Restart steps", {
  content: "reload nginx",
  kb: kb("asset", "procedure", { last_editor: { kind: "agent", name: "Claude Code", at: T2 } }),
  kb_history: [
    { at: T1, author: { kind: "user" }, content: "restart nginx" },
    { at: T2, author: { kind: "agent", name: "Claude Code" }, content: "reload nginx" },
  ],
}, { parent_entry_id: "a1" });
const network = article("k3", "Network", { content: "VLAN 20", kb: kb("folder", "facts") }, { folder_id: "f1" });
const playbook = article("k4", "Patching", { content: "apt upgrade", kb: kb("vault", "playbook") }, { tags: ["Linux"] });
const archived = article("k5", "Old", { content: "x", kb: kb("asset", "facts", { status: "archived" }) }, { parent_entry_id: "a1" });

beforeEach(() => {
  vi.mocked(invoke).mockClear();
  act(() => {
    useEntryStore.setState({
      entries: [asset as never],
      hiddenEntries: [overview, steps, network, playbook, archived] as never[],
      shownVaultId: "lin-A",
      folders: [{ id: "f1", name: "Client X", parent_id: null, sort_order: 0, icon: null, color: null, created_at: "", updated_at: "" }],
      loadAll: vi.fn(async () => undefined),
    });
    useSessionStore.setState({ sessions: [] } as never);
    useVaultStore.setState({ openVaults: [{ id: "lin-A", kind: "personal", name: null, teamId: null, unlocked: true, lockedReason: null }], activeVaultId: "lin-A" });
  });
});

describe("KnowledgePanel", () => {
  it("shows the pinned overview, own articles by kind, then what it inherits", () => {
    const { container } = render(<KnowledgePanel target={{ entryId: "a1" }} />);
    expect(screen.getByText("Nginx front end")).toBeInTheDocument();
    expect(screen.getByText("Procedures")).toBeInTheDocument();
    expect(screen.getByText("Restart steps")).toBeInTheDocument();
    expect(screen.getByLabelText("Not reviewed")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Also applies" })).toHaveAttribute("aria-expanded", "true");
    const rows = [...container.querySelectorAll("[data-cv-kb-article]")].map((r) => r.getAttribute("data-cv-kb-article"));
    expect(rows).toEqual(["k2", "k3", "k4"]);
    expect(screen.queryByText("Old")).not.toBeInTheDocument();
  });

  it("lays every list of articles in a tray card, as a folder's page does, and leaves the overview unboxed", () => {
    const { container } = render(<KnowledgePanel target={{ entryId: "a1" }} />);
    expect(container.querySelector("[data-cv-kb-overview]")?.closest("[data-tray-sheet]")).toBeNull();
    const titles = [...container.querySelectorAll("[data-cv-kb-article]")].map((row) => row.closest("section")?.querySelector("h3")?.textContent);
    expect(titles).toEqual(["Procedures", "Also applies", "Also applies"]);
    expect(container.querySelectorAll("[data-tray-sheet]")).toHaveLength(2);
  });

  it("leaves out the overview's leading heading when it only repeats the asset name", () => {
    render(<KnowledgePanel target={{ entryId: "a1" }} />);
    expect(screen.queryByRole("heading", { name: "web-01" })).toBeNull();
    expect(screen.getByText("Nginx front end")).toBeInTheDocument();
  });

  it("opens an article as a sub-tab of the asset's Info tab, not a new pane tab", async () => {
    render(<KnowledgePanel target={{ entryId: "a1" }} />);
    fireEvent.click(screen.getByText("Restart steps"));
    await waitFor(() => expect(useArticleTabsStore.getState().byHost["dashboard::a1"]).toEqual({ open: [{ vaultId: "lin-A", articleId: "k2" }], active: articleTabKey({ vaultId: "lin-A", articleId: "k2" }) }));
    expect(useSessionStore.getState().sessions).toEqual([]);
  });
});

describe("KnowledgePanel on a folder's page", () => {
  it("lays every list of articles in a tray card, as the lists around it", () => {
    const parent = { id: "f0", name: "Clients", parent_id: null, sort_order: 0, icon: null, color: null, created_at: "", updated_at: "" };
    const inherited = article("k6", "On call", { content: "x", kb: kb("folder", "facts") }, { folder_id: "f0" });
    act(() =>
      useEntryStore.setState((s) => ({ folders: [parent, { ...s.folders[0], parent_id: "f0" }], hiddenEntries: [...s.hiddenEntries, inherited as never] })),
    );
    const { container } = render(<KnowledgePanel target={{ folderId: "f1" }} />);
    const rowOf = (id: string) => container.querySelector(`[data-cv-kb-article="${id}"]`);
    const cardOf = (id: string) => within(rowOf(id)!.closest("[data-tray-sheet]")!.parentElement as HTMLElement);
    expect(cardOf("k3").getByRole("heading", { name: "Facts" })).toBeInTheDocument();
    const toggle = cardOf("k6").getByRole("button", { name: "Also applies" });
    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(rowOf("k6")).toBeNull();
  });
});

describe("ArticleRow", () => {
  it("lets the place before a title take two fifths of the row, not of its own words", () => {
    const { container } = render(<ArticleRow entry={network as never} kb={kb("folder", "facts") as never} context="Production" />);
    const place = container.querySelector("[data-cv-kb-context]")!;
    expect(place).toHaveClass("max-w-2/5", "shrink-0");
    // The box it measures itself against is the row's whole label, not a box inside it that is as wide as its words.
    expect(place.parentElement).toHaveClass("flex", "min-w-0");
    expect(place.parentElement!.parentElement).toHaveClass("truncate");
  });
});

describe("withoutRepeatedTitle", () => {
  it("drops a leading heading that repeats a given name, in any case, and keeps any other", () => {
    expect(withoutRepeatedTitle("# web-01\n\nNginx", ["Overview", "web-01"])).toBe("Nginx");
    expect(withoutRepeatedTitle("  # Web-01 #\nNginx", ["web-01"])).toBe("Nginx");
    expect(withoutRepeatedTitle("# Setup\nNginx", ["web-01"])).toBe("# Setup\nNginx");
    expect(withoutRepeatedTitle("## web-01\nNginx", ["web-01"])).toBe("## web-01\nNginx");
    expect(withoutRepeatedTitle("Nginx", ["web-01"])).toBe("Nginx");
  });
});

describe("EntrySidePanel", () => {
  it("titles the knowledge tab without a count; the list's own line counts the articles", () => {
    render(<EntrySidePanel entry={asset as never} />);
    expect(screen.getByRole("tab", { name: "Knowledge" })).toBeInTheDocument();
    expect(screen.getByText("2 articles")).toBeInTheDocument();
  });

  it("can shrink inside the row beside the details, so its padding stays on screen", () => {
    const { container } = render(<EntrySidePanel entry={asset as never} />);
    const root = container.firstElementChild as HTMLElement;
    expect(root.className).toContain("min-w-0");
    expect(screen.getByRole("tabpanel").className).toContain("px-6");
  });
});

describe("VaultKnowledgeView", () => {
  it("lists every active article with a review queue, and filters", () => {
    render(<VaultKnowledgeView />);
    const queue = screen.getByRole("heading", { name: "Needs review (1)" }).closest("section")!;
    expect(within(queue).getByText("Restart steps")).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("Where"), { target: { value: "vault" } });
    expect(screen.getAllByText("Patching")).toHaveLength(1);
    expect(screen.queryByText("Network")).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "archived" } });
    fireEvent.change(screen.getByLabelText("Where"), { target: { value: "all" } });
    expect(screen.getByText("Old")).toBeInTheDocument();
  });

  it("searches titles and bodies", () => {
    render(<VaultKnowledgeView />);
    fireEvent.change(screen.getByLabelText("Search knowledge"), { target: { value: "vlan" } });
    expect(screen.getByText("Network")).toBeInTheDocument();
    expect(screen.queryByText("Patching")).not.toBeInTheDocument();
  });

  const titles = () => [...document.querySelectorAll("[data-cv-kb-article]")].map((row) => row.querySelector("[data-cv-kb-title]")?.textContent);

  it("leads with Needs review and lists each article once", () => {
    render(<VaultKnowledgeView />);
    const queue = document.querySelector("[data-cv-knowledge-review]") as HTMLElement;
    expect(within(queue).getByRole("heading", { name: "Needs review (1)" })).toBeInTheDocument();
    expect(screen.getByRole("heading", { name: "Everything else" })).toBeInTheDocument();
    expect(queue.compareDocumentPosition(screen.getByRole("heading", { name: "Everything else" })) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const listed = titles();
    expect(listed[0]).toBe("Restart steps");
    expect(new Set(listed).size).toBe(listed.length);
  });

  it("says when nothing matches, and one button takes every filter back", () => {
    render(<VaultKnowledgeView />);
    const all = titles();
    fireEvent.change(screen.getByLabelText("Kind"), { target: { value: "facts" } });
    fireEvent.change(screen.getByLabelText("Search knowledge"), { target: { value: "nowhere" } });
    expect(screen.getByText("No articles match these filters")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Clear filters" }));
    expect(titles()).toEqual(all);
    expect(screen.getByLabelText("Kind")).toHaveValue("all");
  });

  it("keeps the search and the four filters on one row in a wide pane, and gives the search its own line in a narrow one", () => {
    render(<VaultKnowledgeView />);
    const search = screen.getByLabelText("Search knowledge").closest("span")!;
    const row = search.parentElement as HTMLElement;
    expect(row.className).toContain("grid-cols-2");
    expect(row.className).toContain("@3xl:grid-cols-[minmax(0,1fr)_8.75rem_7.5rem_6.5rem_8.75rem]");
    expect(search.className).toContain("col-span-2");
    expect(search.className).toContain("@3xl:col-span-1");
    for (const name of ["Kind", "Where", "Edited by", "State"]) {
      expect(screen.getByLabelText(name).parentElement?.parentElement).toBe(row);
    }
  });

  it("shows one plain list when there is nothing to review or another state filter is on", () => {
    act(() => useEntryStore.setState({ hiddenEntries: [overview, network, playbook] as never[] }));
    const { unmount } = render(<VaultKnowledgeView />);
    expect(screen.queryByText(/Needs review \(/)).not.toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Everything else" })).not.toBeInTheDocument();
    unmount();
  });

  it("lists the review articles alone under the Needs review state", () => {
    render(<VaultKnowledgeView />);
    fireEvent.change(screen.getByLabelText("State"), { target: { value: "review" } });
    expect(document.querySelector("[data-cv-knowledge-review]")).toBeNull();
    expect(titles()).toEqual(["Restart steps"]);
  });
});

describe("ReviewChangesDialog", () => {
  it("shows the agent's change against the baseline and undoes it", async () => {
    const onClose = vi.fn();
    render(<ReviewChangesDialog entry={steps as never} kb={steps.config.kb as never} onClose={onClose} />);
    expect(screen.getByText("restart nginx")).toBeInTheDocument();
    expect(screen.getByText("reload nginx")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Undo changes" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("kb_undo", { id: "k2", vaultId: "lin-A" }));
    expect(onClose).toHaveBeenCalled();
  });

  it("offers Archive for an agent-created article nobody reviewed", () => {
    const history = steps.config.kb_history as unknown[];
    const agentMade = { ...steps, config: { ...steps.config, kb_history: [history[1]] } };
    const onClose = vi.fn();
    render(<ReviewChangesDialog entry={agentMade as never} kb={steps.config.kb as never} onClose={onClose} />);
    expect(screen.getByText("An agent wrote this and nobody has checked it yet")).toBeInTheDocument();
    const footer = [...document.querySelectorAll("[data-cv-dialog-footer] button")] as HTMLElement[];
    expect(footer.map((b) => b.textContent)).toEqual(["Cancel", "Archive", "Keep"]);
    expect(footer.filter((b) => b.className.includes("bg-btn-")).map((b) => b.textContent)).toEqual(["Keep"]);
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(onClose).toHaveBeenCalled();
    expect(invoke).not.toHaveBeenCalledWith("kb_update", expect.anything());
  });
});

describe("lineDiff", () => {
  it("marks added and removed lines", () => {
    expect(lineDiff("a\nb\nc", "a\nB\nc\nd")).toEqual([
      { kind: "same", text: "a" },
      { kind: "removed", text: "b" },
      { kind: "added", text: "B" },
      { kind: "same", text: "c" },
      { kind: "added", text: "d" },
    ]);
  });
});

describe("lineDiff of a new article", () => {
  it("has no removed line when there was no text before", () => {
    expect(lineDiff("", "a")).toEqual([{ kind: "added", text: "a" }]);
  });
});
