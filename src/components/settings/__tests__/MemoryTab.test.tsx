import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { MemoryOverview, MemorySettingsView, OverviewMemory, OverviewVault } from "../../../lib/memorySettings";

const invoke = vi.hoisted(() => vi.fn());
vi.mock("../../../lib/electron", () => ({ invoke, listenSync: vi.fn(() => () => undefined) }));
const toast = vi.hoisted(() => ({ success: vi.fn(), error: vi.fn() }));
vi.mock("../../common/Toast", () => ({ toast }));
const unlockSection = vi.hoisted(() => vi.fn());
vi.mock("../../vault-panel/useVaultSections", () => ({ unlockSection }));

import MemoryTab from "../tabs/MemoryTab";
import { useVaultStore } from "../../../stores/vaultStore";
import { formatDate } from "../../../lib/format";
import type { OpenVaultView } from "../../../stores/open-vault-list";

const WORK: OpenVaultView = { id: "L-work", kind: "personal", name: null, teamId: null, path: "/v/Work.conduit", displayName: "Work", unlocked: true, lockedReason: null };
const HOME: OpenVaultView = { id: "L-home", kind: "personal", name: null, teamId: null, path: "/v/Home.conduit", displayName: "Home", unlocked: true, lockedReason: null };
const CLINIC: OpenVaultView = { id: "tv-clinic", kind: "team", name: "Birchwood Clinic", teamId: "t1", displayName: "Birchwood Clinic", unlocked: true, lockedReason: null };

const SAVED_AT = "2026-12-12T15:00:00.000Z";
const SAVED_ON = formatDate(SAVED_AT);

const memory = (id: string, text: string, extra: Partial<OverviewMemory> = {}): OverviewMemory => ({
  id,
  about: "vault",
  text,
  author: { kind: "agent", name: "Claude" },
  at: SAVED_AT,
  waitingForReview: false,
  ...extra,
});

const vault = (id: string, name: string, extra: Partial<OverviewVault> = {}): OverviewVault => ({
  id,
  name,
  kind: "personal",
  locked: false,
  canWrite: true,
  memories: [],
  unreadable: 0,
  kept: 0,
  overCap: false,
  ...extra,
});

const OVERVIEW: MemoryOverview = {
  vaults: [
    vault("L-work", "Work", { memories: [memory("m1", "Deploys happen on Fridays"), memory("m2", "Prefers short answers", { about: "you", author: { kind: "user" } })], kept: 46 }),
    vault("L-home", "Home"),
    vault("tv-clinic", "Birchwood Clinic", { kind: "team", canWrite: false, memories: [memory("m3", "Clinic closes at 6 pm", { author: { kind: "agent", name: "Claude", person: "Chris" } })], kept: 21 }),
  ],
  moveTargets: [{ id: "L-work", name: "Work" }, { id: "L-home", name: "Home" }],
};

const SETTINGS: MemorySettingsView = {
  useMemory: true,
  home: { choices: [{ id: "L-work", name: "Work" }, { id: "L-home", name: "Home" }], current: { id: "L-work", name: "Work", open: true }, chosen: false },
};

let overview: MemoryOverview;
let settings: MemorySettingsView;

beforeEach(() => {
  overview = OVERVIEW;
  settings = SETTINGS;
  invoke.mockReset();
  toast.success.mockClear();
  toast.error.mockClear();
  unlockSection.mockClear();
  invoke.mockImplementation(async (channel: string) => {
    if (channel === "memory_overview") return overview;
    if (channel === "memory_settings_get") return settings;
    return undefined;
  });
  useVaultStore.setState({ openVaults: [WORK, HOME, CLINIC], activeVaultId: "L-work", recentVaults: ["/v/Work.conduit", "/v/Home.conduit", "/v/Old servers.conduit"], hiddenTeamVaults: [], currentVaultPath: null } as never);
});

afterEach(cleanup);

async function renderPage() {
  render(<MemoryTab />);
  await screen.findByText("Deploys happen on Fridays");
}

const group = (id: string) => document.querySelector<HTMLElement>(`[data-cv-memory-vault="${id}"]`)!;
const item = (id: string) => document.querySelector<HTMLElement>(`[data-cv-memory-item="${id}"]`)!;
const lastCall = (channel: string) => {
  const calls = invoke.mock.calls.filter(([c]) => c === channel);
  return calls[calls.length - 1]?.[1];
};

describe("Settings, Memory: the groups", () => {
  it("lists each open vault with its memories, who saved each and when, and says which are about you", async () => {
    await renderPage();
    expect([...document.querySelectorAll("[data-cv-memory-vault] h3")].map((h) => h.textContent)).toEqual(["Home", "Work", "Birchwood Clinic"]);
    expect(within(group("L-work")).getAllByRole("listitem").map((li) => li.textContent?.replace(/\s+/g, " "))).toEqual([
      expect.stringContaining(`Deploys happen on FridaysSaved by Claude, ${SAVED_ON}`),
      expect.stringContaining(`Prefers short answersSaved by You, ${SAVED_ON} · About you`),
    ]);
    expect(within(group("L-home")).getByText("No memories in this vault.")).toBeTruthy();
    expect(item("m3").textContent).toContain("Saved by Chris's agent");
  });

  it("lists a locked vault with Unlock and no memories, and unlocking asks for that vault", async () => {
    await renderPage();
    const locked = document.querySelector<HTMLElement>('[data-cv-memory-vault-locked="Old servers"]')!;
    expect(locked.textContent).toContain("Locked. Unlock it to see its memories.");
    fireEvent.click(within(locked).getByRole("button", { name: "Unlock" }));
    expect(unlockSection).toHaveBeenCalledWith(expect.objectContaining({ name: "Old servers", path: "/v/Old servers.conduit" }));
  });

  it("shows a secret as a word, never its ref", async () => {
    overview = { ...OVERVIEW, vaults: [vault("L-work", "Work", { memories: [memory("m1", "Wi-Fi is {{secret:11111111-2222-3333-4444-555555555555|Lab Wi-Fi}}")] })] };
    render(<MemoryTab />);
    expect((await screen.findByText("Wi-Fi is [secret: Lab Wi-Fi]")).textContent).not.toContain("{{");
  });

  it("warns on a vault whose kept memories pass the load cap, and on no other", async () => {
    overview = {
      ...OVERVIEW,
      vaults: [vault("L-work", "Work", { memories: [memory("m1", "Deploys happen on Fridays")], kept: 4001, overCap: true }), vault("L-home", "Home", { memories: [memory("m4", "Tea")], kept: 4000 })],
    };
    render(<MemoryTab />);
    await screen.findByText("Deploys happen on Fridays");
    expect(group("L-work").querySelector("[data-cv-memory-over-cap]")?.textContent).toContain("add up to 4,001 characters");
    expect(group("L-work").querySelector("[data-cv-memory-over-cap]")?.textContent).toContain("loads at most 4,000");
    expect(group("L-home").querySelector("[data-cv-memory-over-cap]")).toBeNull();
  });

  it("tells how many memories could not be opened, instead of listing them", async () => {
    overview = { ...OVERVIEW, vaults: [vault("L-work", "Work", { memories: [memory("m1", "Deploys happen on Fridays")], unreadable: 2 })] };
    render(<MemoryTab />);
    await screen.findByText("Deploys happen on Fridays");
    expect(group("L-work").textContent).toContain("2 memories can't be opened with this vault's key");
  });

  it("shows a team memory read only for a viewer: no edit, move or delete", async () => {
    await renderPage();
    expect(within(group("tv-clinic")).getByText("Read only")).toBeTruthy();
    expect(within(item("m3")).queryByRole("button")).toBeNull();
    expect(within(item("m1")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Edit", "Move", "Delete"]);
  });

  it("marks a team memory that waits for review", async () => {
    overview = { ...OVERVIEW, vaults: [vault("tv-clinic", "Birchwood Clinic", { kind: "team", canWrite: false, memories: [memory("m3", "Clinic closes at 6 pm", { waitingForReview: true })] })] };
    render(<MemoryTab />);
    await screen.findByText("Clinic closes at 6 pm");
    expect(item("m3").textContent).toContain("Waiting for review");
  });
});

describe("Settings, Memory: edit, delete and move", () => {
  it("edits a memory: the new text goes to the main process, and a bad text can't be saved", async () => {
    await renderPage();
    fireEvent.click(within(item("m1")).getByRole("button", { name: "Edit" }));
    const field = screen.getByLabelText("Memory text") as HTMLInputElement;
    expect(field.value).toBe("Deploys happen on Fridays");

    fireEvent.change(field, { target: { value: "a".repeat(301) } });
    expect((screen.getByRole("button", { name: "Save" }) as HTMLButtonElement).disabled).toBe(true);
    expect(item("m1").textContent).toContain("at most 300 characters");

    fireEvent.change(field, { target: { value: "  Deploys happen on Thursdays " } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(lastCall("memory_edit")).toEqual({ vaultId: "L-work", memoryId: "m1", text: "Deploys happen on Thursdays" });
    await waitFor(() => expect(screen.queryByLabelText("Memory text")).toBeNull());
  });

  it("cancels an edit without asking the main process to change anything", async () => {
    await renderPage();
    fireEvent.click(within(item("m1")).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Memory text"), { target: { value: "Something else" } });
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByLabelText("Memory text")).toBeNull();
    expect(invoke.mock.calls.some(([c]) => c === "memory_edit")).toBe(false);
  });

  it("keeps the edit open and says why when the main process refuses it", async () => {
    invoke.mockImplementation(async (channel: string) => {
      if (channel === "memory_edit") throw new Error("A memory is one line. Save each fact as its own memory.");
      return channel === "memory_overview" ? overview : settings;
    });
    await renderPage();
    fireEvent.click(within(item("m1")).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByLabelText("Memory text"), { target: { value: "Changed" } });
    await act(async () => fireEvent.click(screen.getByRole("button", { name: "Save" })));
    expect(toast.error).toHaveBeenCalledWith("Couldn't save this memory", "A memory is one line. Save each fact as its own memory.");
    expect(screen.getByLabelText("Memory text")).toBeTruthy();
  });

  it("deletes only after the user confirms", async () => {
    await renderPage();
    fireEvent.click(within(item("m1")).getByRole("button", { name: "Delete" }));
    fireEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(invoke.mock.calls.some(([c]) => c === "memory_delete")).toBe(false);

    fireEvent.click(within(item("m1")).getByRole("button", { name: "Delete" }));
    expect(screen.getByRole("dialog").textContent).toContain("Deploys happen on Fridays");
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" })));
    expect(lastCall("memory_delete")).toEqual({ vaultId: "L-work", memoryId: "m1" });
    expect(toast.success).toHaveBeenCalledWith("Memory deleted", expect.any(String));
  });

  it("moves a memory to another vault the user can write, offering no other", async () => {
    await renderPage();
    fireEvent.click(within(item("m1")).getByRole("button", { name: "Move" }));
    const target = within(screen.getByRole("dialog")).getByRole("combobox") as HTMLSelectElement;
    expect([...target.options].map((o) => o.textContent)).toEqual(["Home"]);
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Move" })));
    expect(lastCall("memory_move")).toEqual({ vaultId: "L-work", memoryId: "m1", targetVaultId: "L-home" });
    expect(toast.success).toHaveBeenCalledWith("Memory moved", "It is now in Home.");
  });

  it("offers no Move when there is no other vault to move to", async () => {
    overview = { ...OVERVIEW, moveTargets: [{ id: "L-work", name: "Work" }] };
    await renderPage();
    expect(within(item("m1")).queryByRole("button", { name: "Move" })).toBeNull();
    expect(within(item("m1")).getByRole("button", { name: "Edit" })).toBeTruthy();
  });
});

describe("Settings, Memory: the home picker and the switch", () => {
  it("offers the personal vaults and an automatic choice, and picking one sends it", async () => {
    await renderPage();
    const picker = screen.getByLabelText("Memory home") as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(["Automatic", "Work", "Home"]);
    expect(screen.getByText("Memories about you go in a personal vault. Now: Work")).toBeTruthy();
    expect(picker.value).toBe("");
    await act(async () => fireEvent.change(picker, { target: { value: "L-home" } }));
    expect(lastCall("memory_home_set")).toEqual({ vaultId: "L-home" });
  });

  it("goes back to automatic when the user picks it", async () => {
    settings = { ...SETTINGS, home: { ...SETTINGS.home, chosen: true, current: { id: "L-home", name: "Home", open: true } } };
    await renderPage();
    const picker = screen.getByLabelText("Memory home") as HTMLSelectElement;
    expect(picker.value).toBe("L-home");
    await act(async () => fireEvent.change(picker, { target: { value: "" } }));
    expect(lastCall("memory_home_set")).toEqual({ vaultId: null });
  });

  it("names a chosen home that is locked, and offers no team vault", async () => {
    settings = { useMemory: true, home: { choices: [{ id: "L-work", name: "Work" }], current: { id: "L-gone", name: "Old home", open: false }, chosen: true } };
    await renderPage();
    const picker = screen.getByLabelText("Memory home") as HTMLSelectElement;
    expect([...picker.options].map((o) => o.textContent)).toEqual(["Automatic", "Work", "Old home (locked)"]);
    expect(picker.value).toBe("L-gone");
  });

  it("turns Use memory off and says memories are kept, then on again", async () => {
    await renderPage();
    const toggle = screen.getByRole("switch", { name: "Use memory" });
    expect(toggle.getAttribute("aria-checked")).toBe("true");
    settings = { ...SETTINGS, useMemory: false };
    await act(async () => fireEvent.click(toggle));
    expect(lastCall("memory_use_set")).toEqual({ on: false });
    await waitFor(() => expect(screen.getByRole("switch", { name: "Use memory" }).getAttribute("aria-checked")).toBe("false"));
    expect(document.querySelector("[data-cv-memory-tab]")!.textContent).toContain("the ones you have are kept.");
    expect(screen.getByText(/Memory is off on this computer/)).toBeTruthy();
    settings = SETTINGS;
    await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Use memory" })));
    expect(lastCall("memory_use_set")).toEqual({ on: true });
  });

  it("tells the chat pane the switch changed, so its Memory off tag follows", async () => {
    const { useMemorySwitchStore } = await import("../../../stores/memorySwitchStore");
    useMemorySwitchStore.setState({ on: true });
    await renderPage();
    settings = { ...SETTINGS, useMemory: false };
    await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Use memory" })));
    expect(useMemorySwitchStore.getState().on).toBe(false);
    settings = SETTINGS;
    await act(async () => fireEvent.click(screen.getByRole("switch", { name: "Use memory" })));
    expect(useMemorySwitchStore.getState().on).toBe(true);
  });
});

describe("Settings, Memory: To review", () => {
  const WAITING_AT = "2026-12-12T16:00:00.000Z";
  const clinic = (...memories: OverviewMemory[]) =>
    vault("tv-clinic", "Birchwood Clinic", { kind: "team", memories });
  const agent = { kind: "agent", name: "Claude", person: "Chris" } as const;
  const review = () => document.querySelector<HTMLElement>("[data-cv-memory-review]");
  const entry = (id: string) => document.querySelector<HTMLElement>(`[data-cv-review-item="${id}"]`)!;

  async function renderWith(...memories: OverviewMemory[]) {
    overview = { ...OVERVIEW, vaults: [vault("L-work", "Work"), clinic(...memories)] };
    render(<MemoryTab />);
    await screen.findByText("To review");
  }

  it("lists a new agent-saved team memory with who saved it, no chat uses it, and Keep and Delete", async () => {
    await renderWith(memory("n1", "Clinic closes at 6 pm", { author: agent, at: WAITING_AT, waitingForReview: true, keptText: null }));

    expect(entry("n1").textContent).toContain("Clinic closes at 6 pm");
    expect(entry("n1").textContent).toContain("Birchwood Clinic");
    expect(entry("n1").textContent).toContain("Saved by Chris's agent");
    expect(entry("n1").textContent).toContain("No chat uses it until you keep it.");
    expect(within(entry("n1")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Keep", "Delete"]);
  });

  it("lists a changed team memory with the kept text chats still use, and Keep and Undo", async () => {
    await renderWith(memory("c1", "Clinic closes at 8 pm", { author: agent, at: WAITING_AT, waitingForReview: true, keptText: "Clinic closes at 6 pm" }));

    expect(entry("c1").textContent).toContain("Clinic closes at 8 pm");
    expect(entry("c1").textContent).toContain("Chats still use: Clinic closes at 6 pm");
    expect(within(entry("c1")).getAllByRole("button").map((b) => b.textContent)).toEqual(["Keep", "Undo"]);
  });

  it("Keep, Undo and Delete go to the main process for that memory", async () => {
    await renderWith(
      memory("n1", "Clinic closes at 6 pm", { author: agent, at: WAITING_AT, waitingForReview: true, keptText: null }),
      memory("c1", "Clinic closes at 8 pm", { author: agent, at: WAITING_AT, waitingForReview: true, keptText: "Clinic closes at 6 pm" }),
    );

    await act(async () => fireEvent.click(within(entry("n1")).getByRole("button", { name: "Keep" })));
    expect(lastCall("memory_keep")).toEqual({ vaultId: "tv-clinic", memoryId: "n1", at: WAITING_AT });

    await act(async () => fireEvent.click(within(entry("c1")).getByRole("button", { name: "Undo" })));
    expect(lastCall("memory_review_undo")).toEqual({ vaultId: "tv-clinic", memoryId: "c1" });

    fireEvent.click(within(entry("n1")).getByRole("button", { name: "Delete" }));
    await act(async () => fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Delete" })));
    expect(lastCall("memory_delete")).toEqual({ vaultId: "tv-clinic", memoryId: "n1" });
  });

  it("is not shown to a viewer, and not when nothing waits", async () => {
    overview = { ...OVERVIEW, vaults: [vault("tv-clinic", "Birchwood Clinic", { kind: "team", canWrite: false, memories: [memory("n1", "Clinic closes at 6 pm", { waitingForReview: true, keptText: null })] })] };
    render(<MemoryTab />);
    await screen.findAllByText("Clinic closes at 6 pm");
    expect(review()).toBeNull();
    cleanup();

    overview = OVERVIEW;
    await renderPage();
    expect(review()).toBeNull();
  });

  it("shows a memory the vault's editors have not seen yet in its own vault group too, with the waiting badge", async () => {
    await renderWith(memory("n1", "Clinic closes at 6 pm", { author: agent, at: WAITING_AT, waitingForReview: true, keptText: null }));
    expect(item("n1").textContent).toContain("Waiting for review");
  });
});

describe("a memory being edited when the list changes", () => {
  it("keeps the edit with its own memory", async () => {
    const { default: MemoryVaultGroup } = await import("../memory/MemoryVaultGroup");
    const api = { edit: vi.fn(async () => true), remove: vi.fn(async () => true), move: vi.fn(async () => true) };
    const work = OVERVIEW.vaults[0];
    const { rerender } = render(<MemoryVaultGroup vault={work} api={api as never} moveTargets={OVERVIEW.moveTargets} />);
    const first = document.querySelector('[data-cv-memory-item="m1"]') as HTMLElement;
    fireEvent.click(within(first).getByRole("button", { name: "Edit" }));
    fireEvent.change(screen.getByRole("textbox", { name: "Memory text" }), { target: { value: "fake edit of m1" } });

    rerender(<MemoryVaultGroup vault={{ ...work, memories: work.memories.slice(1) }} api={api as never} moveTargets={OVERVIEW.moveTargets} />);

    expect(screen.queryByRole("textbox", { name: "Memory text" })).toBeNull();
    expect(screen.queryByDisplayValue("fake edit of m1")).toBeNull();
    expect(screen.getByText("Prefers short answers")).toBeTruthy();
  });
});
