import { act, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import type { HomeMemory } from "../../../../lib/memoryHome";
import { entry, minutesAgo } from "../../__tests__/fixtures";
import { seedHomeStores, type SeededVault } from "./homeTestStores";

const invoke = vi.hoisted(() => vi.fn());
const listeners = vi.hoisted(() => new Map<string, (e: { payload: unknown }) => void>());
vi.mock("../../../../lib/electron", () => ({
  invoke,
  listen: vi.fn(async () => () => undefined),
  listenSync: vi.fn((channel: string, handler: (e: { payload: unknown }) => void) => {
    listeners.set(channel, handler);
    return () => listeners.delete(channel);
  }),
}));
const toastError = vi.hoisted(() => vi.fn());
vi.mock("../../../common/Toast", () => ({ toast: { error: toastError, success: vi.fn(), info: vi.fn(), warning: vi.fn() } }));
vi.mock("../../../../lib/openDashboard", () => ({ openKnowledgeView: vi.fn(), openDashboardForEntry: vi.fn(), openFolderView: vi.fn() }));

const { default: AgentLearningsCard, useAgentLearnings } = await import("../AgentLearningsCard");
const { openKnowledgeView } = await import("../../../../lib/openDashboard");
const { useVaultStore } = await import("../../../../stores/vaultStore");
const { useEntryStore } = await import("../../../../stores/entryStore");
const { useArticleTabsStore } = await import("../../../../stores/articleTabsStore");
const { KNOWLEDGE_SESSION_ID } = await import("../../../../lib/dashboardSessions");

function Card() {
  return <AgentLearningsCard learnings={useAgentLearnings()} />;
}

const memory = (o: Partial<HomeMemory> = {}): HomeMemory => ({
  id: "m1",
  vault: { id: "L1", name: "Work" },
  about: "you",
  text: "I like short answers",
  agent: "Claude",
  at: minutesAgo(5),
  waitingForReview: false,
  ...o,
});

const article = (name: string, at: string) =>
  entry({
    id: `k-${name}`,
    name,
    entry_type: "document",
    updated_at: at,
    config: { content: "x", kb: { v: 1, scope: "vault", kind: "facts", summary: "", pinned: false, status: "active", author: { kind: "user" }, last_editor: { kind: "agent", name: "Codex", at } } },
  });

/** An agent edit the user has already reviewed. */
const reviewed = (name: string, at: string) => {
  const e = article(name, at);
  (e.config as { kb: { reviewed_at?: string } }).kb.reviewed_at = minutesAgo(0);
  return e;
};

/** `memories` is what the main process answers memory_home_list with; each call takes the next answer when a list is given. */
function setup(memories: HomeMemory[] | HomeMemory[][], vaults: SeededVault[] = [{ id: "L1", name: "Work" }]) {
  const answers = Array.isArray(memories[0]) || memories.length === 0 ? (memories as HomeMemory[][]) : [memories as HomeMemory[]];
  let call = 0;
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "memory_home_list") return answers[Math.min(call++, answers.length - 1)] ?? [];
    return undefined;
  });
  seedHomeStores({ vaults });
  return render(<Card />);
}

beforeEach(() => {
  invoke.mockReset();
  toastError.mockReset();
  listeners.clear();
});

describe("memories on the Agent learnings card", () => {
  it("shows a memory's text, agent, time and Undo, without the vault while one vault is open", async () => {
    setup([memory()]);
    const text = await screen.findByText("I like short answers");
    const row = text.closest("[data-cv-memory-row]") as HTMLElement;
    expect(within(row).getByText(/Claude/)).toBeInTheDocument();
    expect(within(row).getByText(/5m ago/)).toBeInTheDocument();
    expect(within(row).queryByText(/Work/)).toBeNull();
    expect(within(row).getByRole("button", { name: "Undo" })).toBeInTheDocument();
  });

  it("names the vault on each row when several vaults are open", async () => {
    setup([memory({ vault: { id: "L2", name: "Lab" } })], [{ id: "L1", name: "Work" }, { id: "L2", name: "Lab" }]);
    const row = (await screen.findByText("I like short answers")).closest("[data-cv-memory-row]") as HTMLElement;
    expect(within(row).getByText(/Lab/)).toBeInTheDocument();
  });

  it("names the teammate whose agent saved a team memory", async () => {
    setup([memory({ person: "Chris" })]);
    const row = (await screen.findByText("I like short answers")).closest("[data-cv-memory-row]") as HTMLElement;
    expect(within(row).getByText(/Memory · Chris's agent ·/)).toBeInTheDocument();
    expect(within(row).queryByText(/Claude/)).toBeNull();
  });

  it("marks a team memory that waits for review", async () => {
    setup([memory({ waitingForReview: true })]);
    const row = (await screen.findByText("I like short answers")).closest("[data-cv-memory-row]") as HTMLElement;
    expect(within(row).getByText("Waiting for review")).toBeInTheDocument();
  });

  it("with nothing to review, lists memories and knowledge edits together, newest first", async () => {
    setup(
      [memory({ id: "m1", text: "Newest memory", at: minutesAgo(1) }), memory({ id: "m2", text: "Oldest memory", at: minutesAgo(90) })],
      [{ id: "L1", name: "Work", hiddenEntries: [reviewed("Middle article", minutesAgo(30))] }],
    );
    await screen.findByText("Newest memory");
    const order = ["Newest memory", "Middle article", "Oldest memory"].map((t) => screen.getByText(t));
    for (let i = 0; i < order.length - 1; i++) {
      expect(order[i].compareDocumentPosition(order[i + 1]) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    }
  });

  it("lists only the agent edits that wait for review under Needs review, not the newest learnings", async () => {
    setup(
      [memory({ text: "Newest memory", at: minutesAgo(2) })],
      [{ id: "L1", name: "Work", hiddenEntries: [reviewed("Change log", minutesAgo(1)), article("Overview", minutesAgo(600))] }],
    );
    expect(await screen.findByText("Needs review")).toBeInTheDocument();
    expect(screen.getByText("1 article to review")).toBeInTheDocument();
    expect(screen.getByText("Overview")).toBeInTheDocument();
    expect(screen.queryByText("Change log")).toBeNull();
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_home_list", expect.anything()));
    expect(screen.queryByText("Newest memory")).toBeNull();
  });

  it("holds the same articles as the Knowledge view's review queue, including one marked for review", async () => {
    const marked = reviewed("Disk runbook", minutesAgo(40));
    (marked.config as { kb: { status: string } }).kb.status = "needs_review";
    setup([], [{ id: "L1", name: "Work", hiddenEntries: [marked, reviewed("Change log", minutesAgo(1))] }]);
    expect(await screen.findByText("1 article to review")).toBeInTheDocument();
    expect(screen.getByText("Disk runbook")).toBeInTheDocument();
    expect(screen.queryByText("Change log")).toBeNull();
  });

  it("shows no card when there are no memories and no knowledge edits", async () => {
    const { container } = setup([]);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_home_list", expect.anything()));
    expect(container).toBeEmptyDOMElement();
  });

  it("undoes a row from Home and drops it from the card", async () => {
    setup([[memory()], []]);
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_home_undo", { vaultId: "L1", memoryId: "m1", at: expect.any(String) }));
    await waitFor(() => expect(screen.queryByText("I like short answers")).toBeNull());
  });

  it("says why Undo failed and keeps the row", async () => {
    setup([memory()]);
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "memory_home_undo") throw new Error("This memory changed since the card showed it.");
      return [memory()];
    });
    fireEvent.click(await screen.findByRole("button", { name: "Undo" }));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Could not undo", "This memory changed since the card showed it."));
    expect(screen.getByText("I like short answers")).toBeInTheDocument();
  });

  it("reloads when a chat saves a memory", async () => {
    setup([[], [memory({ text: "Saved just now" })]]);
    await waitFor(() => expect(invoke).toHaveBeenCalledWith("memory_home_list", expect.anything()));
    act(() => listeners.get("chat:event")!({ payload: { chatId: "c1", event: { type: "memory_changed" } } }));
    expect(await screen.findByText("Saved just now")).toBeInTheDocument();
  });
});

describe("articles from a vault that is not in front", () => {
  const waitingIn = (vaultId: string, name: string, at: string) => ({ ...article(name, at), id: `${vaultId}-${name}` });

  /** Work in front, Lab behind; activateVault moves the lists as the real one does once the vault is in front. */
  function setupTwo(work: ReturnType<typeof article>[], lab: ReturnType<typeof article>[], labStillHas = lab) {
    setup([], [{ id: "L1", name: "Work", hiddenEntries: work }, { id: "L2", name: "Lab", hiddenEntries: lab }]);
    const activateVault = vi.fn(async (id: string) => {
      const lists = id === "L2" ? { entries: [], hiddenEntries: labStillHas, folders: [] } : { entries: [], hiddenEntries: work, folders: [] };
      useEntryStore.setState({ ...lists, shownVaultId: id });
      useVaultStore.setState({ activeVaultId: id });
    });
    useVaultStore.setState({ activateVault } as never);
    useArticleTabsStore.setState({ byHost: {} });
    vi.mocked(openKnowledgeView).mockClear();
    return activateVault;
  }

  it("brings the article's vault to front, then opens it", async () => {
    const activateVault = setupTwo([], [waitingIn("L2", "Lab runbook", minutesAgo(5))]);
    fireEvent.click(await screen.findByText("Lab runbook"));
    await waitFor(() => expect(useArticleTabsStore.getState().byHost[KNOWLEDGE_SESSION_ID]?.open).toContainEqual({ vaultId: "L2", articleId: "L2-Lab runbook" }));
    expect(activateVault).toHaveBeenCalledWith("L2");
    expect(toastError).not.toHaveBeenCalled();
  });

  it("says so when the article is gone by the time it opens", async () => {
    setupTwo([], [waitingIn("L2", "Lab runbook", minutesAgo(5))], []);
    fireEvent.click(await screen.findByText("Lab runbook"));
    await waitFor(() => expect(toastError).toHaveBeenCalledWith("Couldn't open the article", "It is not in the vault any more."));
    expect(useArticleTabsStore.getState().byHost[KNOWLEDGE_SESSION_ID]).toBeUndefined();
  });

  it("Review brings the vault with articles to review to front before the Knowledge view opens", async () => {
    const activateVault = setupTwo([], [waitingIn("L2", "Lab runbook", minutesAgo(5))]);
    fireEvent.click(await screen.findByRole("button", { name: "Review" }));
    await waitFor(() => expect(openKnowledgeView).toHaveBeenCalled());
    expect(activateVault).toHaveBeenCalledWith("L2");
  });

  it("Review keeps the vault in front while it has articles to review", async () => {
    const activateVault = setupTwo([waitingIn("L1", "Work runbook", minutesAgo(50))], [waitingIn("L2", "Lab runbook", minutesAgo(5))]);
    expect(await screen.findByText("2 articles to review")).toBeInTheDocument();
    fireEvent.click(screen.getByRole("button", { name: "Review" }));
    await waitFor(() => expect(openKnowledgeView).toHaveBeenCalled());
    expect(activateVault).not.toHaveBeenCalled();
  });
});
