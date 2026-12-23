import { describe, it, expect, beforeEach, vi } from "vitest";

// A fresh import is a fresh app start: the store reads what the last run saved.
async function loadStore(): Promise<typeof import("../chatListUiStore")> {
  vi.resetModules();
  return import("../chatListUiStore");
}

beforeEach(() => {
  localStorage.clear();
});

describe("the open parts of the chat list", () => {
  it("starts with Scheduled and Archived closed when nothing was saved", async () => {
    const { useChatListUiStore } = await loadStore();
    expect(useChatListUiStore.getState()).toMatchObject({ showScheduled: false, showArchived: false });
  });

  it.each([
    ["Scheduled", "toggleScheduled", "showScheduled"],
    ["Archived", "toggleArchived", "showArchived"],
  ] as const)("keeps %s open, then closed, across a restart", async (_part, toggle, shown) => {
    const first = await loadStore();
    first.useChatListUiStore.getState()[toggle]();

    const second = await loadStore();
    expect(second.useChatListUiStore.getState()[shown]).toBe(true);
    second.useChatListUiStore.getState()[toggle]();

    const third = await loadStore();
    expect(third.useChatListUiStore.getState()[shown]).toBe(false);
  });

  it("keeps Scheduled open when it is set from outside the list, as the app menu does", async () => {
    const first = await loadStore();
    first.useChatListUiStore.setState({ showScheduled: true });

    const second = await loadStore();
    expect(second.useChatListUiStore.getState().showScheduled).toBe(true);
  });

  it("does not bring a dialog back after a restart", async () => {
    const first = await loadStore();
    first.useChatListUiStore.getState().open({ kind: "schedule", chat: null });

    const second = await loadStore();
    expect(second.useChatListUiStore.getState().dialog).toBeNull();
  });
});
