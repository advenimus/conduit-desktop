import { act, fireEvent, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../lib/electron", () => ({
  invoke: vi.fn(async () => ({})),
  listenSync: vi.fn(() => () => undefined),
}));

const { useEntryStore } = await import("../../../stores/entryStore");
const { useVaultStore } = await import("../../../stores/vaultStore");
const { useArticleTabsStore, articleTabKey } = await import("../../../stores/articleTabsStore");
const { useSessionStore } = await import("../../../stores/sessionStore");
const { unsavedArticlesIn, useUnsavedArticlesStore } = await import("../../../stores/unsavedArticlesStore");
const { default: DashboardSubTabs } = await import("../DashboardSubTabs");

const HOST = "dashboard::a1";
const article = (id: string, name: string) => ({
  id, name, entry_type: "document", folder_id: null, parent_entry_id: "a1", sort_order: 0, host: null, port: null,
  credential_id: null, username: null, domain: null, icon: null, color: null, tags: [], is_favorite: false, notes: null,
  credential_type: null, created_at: "x", updated_at: new Date().toISOString(),
  config: { content: `body of ${name}`, kb: { v: 1, scope: "asset", kind: "procedure", summary: "", pinned: false, status: "active", author: { kind: "user" } } },
});

const WORK = "L-work";
const LAB = "L-lab";
const tab = (articleId: string, vaultId = WORK) => ({ vaultId, articleId });
const key = (articleId: string, vaultId = WORK) => articleTabKey(tab(articleId, vaultId));
const workLists = () => ({ entries: [], hiddenEntries: [article("k1", "Restart"), article("k2", "Backups")] as never[], folders: [] });
const labLists = () => ({ entries: [], hiddenEntries: [article("k9", "Lab notes")] as never[], folders: [] });

/** Puts `front` in front, as activating a vault does: its lists become the top-level ones, the other's go to byVault. */
function inFront(front: string) {
  const [shown, other] = front === WORK ? [workLists(), { [LAB]: labLists() }] : [labLists(), { [WORK]: workLists() }];
  useEntryStore.setState({ ...shown, byVault: other, shownVaultId: front });
  useVaultStore.setState({ activeVaultId: front });
}

beforeEach(() => {
  act(() => {
    useVaultStore.setState({
      openVaults: [
        { id: WORK, kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", displayName: "Work", unlocked: true, lockedReason: null },
        { id: LAB, kind: "personal", name: null, teamId: null, path: "/v/Lab.conduit", displayName: "Lab", unlocked: true, lockedReason: null },
      ],
    } as never);
    inFront(WORK);
    useSessionStore.setState({ sessions: [{ id: HOST, type: "dashboard", title: "web (Info)", status: "connected", entryId: "a1" }] } as never);
    useArticleTabsStore.setState({ byHost: {} });
    useUnsavedArticlesStore.setState({ byEditor: {} });
  });
});

const ui = () =>
  render(
    <DashboardSubTabs host={HOST} homeLabel="Info" visible>
      <p>asset details</p>
    </DashboardSubTabs>,
  );

describe("DashboardSubTabs", () => {
  it("shows only the dashboard until an article is opened", () => {
    ui();
    expect(screen.queryByRole("tablist", { name: "Open articles" })).not.toBeInTheDocument();
    expect(screen.getByText("asset details")).toBeInTheDocument();
  });

  it("switches between the dashboard and open articles, and closes them like browser tabs", () => {
    act(() => {
      useArticleTabsStore.getState().openTab(HOST, tab("k1"));
      useArticleTabsStore.getState().openTab(HOST, tab("k2"));
    });
    ui();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Info", "Restart", "Backups"]);
    expect(screen.getByText("body of Backups")).toBeVisible();

    fireEvent.click(screen.getByText("Info"));
    expect(screen.getByText("asset details").parentElement).not.toHaveClass("hidden");
    fireEvent.click(screen.getByText("Restart"));
    expect(screen.getByText("body of Restart")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "Close Restart" }));
    expect(useArticleTabsStore.getState().byHost[HOST]).toEqual({ open: [tab("k2")], active: key("k2") });
    fireEvent.click(screen.getByRole("button", { name: "Close Backups" }));
    expect(useArticleTabsStore.getState().byHost[HOST]).toEqual({ open: [], active: null });
    expect(screen.queryByRole("tablist", { name: "Open articles" })).not.toBeInTheDocument();
  });

  it("forgets a closed dashboard tab's articles", () => {
    act(() => useArticleTabsStore.getState().openTab(HOST, tab("k1")));
    act(() => useSessionStore.setState({ sessions: [] } as never));
    expect(useArticleTabsStore.getState().byHost[HOST]).toBeUndefined();
  });

  it("keeps an article open with its unsaved draft while another vault is in front, and its tab says so truly", () => {
    act(() => useArticleTabsStore.getState().openTab(HOST, tab("k1")));
    ui();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Article text" }), { target: { value: "draft kept across vaults" } });

    act(() => inFront(LAB));
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Info", "Restart"]);
    expect(screen.getByLabelText("Unsaved changes")).toBeInTheDocument();
    expect(screen.getByText("Restart is in Work")).toBeInTheDocument();
    expect(screen.getByText("Your unsaved changes are kept")).toBeInTheDocument();
    expect(screen.queryByRole("textbox", { name: "Article text" })).toBeNull();

    act(() => inFront(WORK));
    expect(screen.getByRole("textbox", { name: "Article text" })).toHaveValue("draft kept across vaults");
  });

  it("brings the article's vault to front from the article's tab", async () => {
    const activateVault = vi.fn(async (id: string) => inFront(id));
    act(() => {
      useVaultStore.setState({ activateVault } as never);
      useArticleTabsStore.getState().openTab(HOST, tab("k1"));
      inFront(LAB);
    });
    ui();
    fireEvent.click(screen.getByRole("button", { name: "Switch to Work" }));
    expect(activateVault).toHaveBeenCalledWith(WORK);
    expect(await screen.findByText("body of Restart")).toBeInTheDocument();
  });

  it("tells apart the same article id open from two vaults", () => {
    act(() => {
      useEntryStore.setState({ byVault: { [LAB]: { entries: [], hiddenEntries: [article("k1", "Restart (copy)")] as never[], folders: [] } } });
      useArticleTabsStore.getState().openTab(HOST, tab("k1"));
      useArticleTabsStore.getState().openTab(HOST, tab("k1", LAB));
    });
    ui();
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Info", "Restart", "Restart (copy)"]);
    fireEvent.click(screen.getByRole("button", { name: "Close Restart (copy)" }));
    expect(useArticleTabsStore.getState().byHost[HOST]).toEqual({ open: [tab("k1")], active: key("k1") });
  });

  it("keeps an article's unsaved draft with that article when a tab before it closes", () => {
    act(() => {
      useArticleTabsStore.getState().openTab(HOST, tab("k1"));
      useArticleTabsStore.getState().openTab(HOST, tab("k2"));
    });
    ui();
    fireEvent.click(screen.getByText("Restart"));
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Article text" }), { target: { value: "fake-draft-for-restart !!fake-secret!!" } });

    fireEvent.click(screen.getByRole("button", { name: "Close Restart" }));
    fireEvent.click(screen.getByRole("button", { name: "Discard" }));

    expect(useArticleTabsStore.getState().byHost[HOST]).toEqual({ open: [tab("k2")], active: key("k2") });
    expect(screen.queryByRole("textbox", { name: "Article text" })).toBeNull();
    expect(document.body.textContent).not.toContain("fake-draft-for-restart");
    expect(document.body.textContent).not.toContain("fake-secret");
    expect(screen.getByText("body of Backups")).toBeInTheDocument();
  });

  it("names an article's unsaved changes to its vault's lock, and drops them when the vault locks: the tab comes back with no unsaved mark", () => {
    act(() => useArticleTabsStore.getState().openTab(HOST, tab("k1")));
    ui();
    fireEvent.click(screen.getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Article text" }), { target: { value: "fake-draft-before-lock" } });
    expect(unsavedArticlesIn([WORK])).toEqual(["Restart"]);
    expect(unsavedArticlesIn([LAB])).toEqual([]);

    // Work locks with Lab in front: its lists go.
    act(() => {
      useEntryStore.setState({ ...labLists(), byVault: {}, shownVaultId: LAB });
      useVaultStore.setState({ activeVaultId: LAB });
    });
    expect(screen.queryByRole("tablist", { name: "Open articles" })).toBeNull();
    expect(unsavedArticlesIn([WORK])).toEqual([]);

    act(() => inFront(WORK));
    expect(screen.getAllByRole("tab").map((t) => t.textContent)).toEqual(["Info", "Restart"]);
    expect(screen.queryByLabelText("Unsaved changes")).toBeNull();
    expect(screen.queryByRole("textbox", { name: "Article text" })).toBeNull();
    expect(screen.getByText("body of Restart")).toBeInTheDocument();
    expect(document.body.textContent).not.toContain("fake-draft-before-lock");
    fireEvent.click(screen.getByRole("button", { name: "Close Restart" }));
    expect(screen.queryByRole("button", { name: "Discard" })).toBeNull();
    expect(useArticleTabsStore.getState().byHost[HOST]).toEqual({ open: [], active: null });
  });
});
