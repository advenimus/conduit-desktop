import { beforeEach, describe, expect, it, vi } from "vitest";
import { act, fireEvent, render, screen, within } from "@testing-library/react";
import AppShell from "../AppShell";
import { useShellStore } from "../../../stores/shellStore";

vi.hoisted(() => {
  Object.assign(globalThis, { electron: { invoke: async () => null, on: () => () => undefined } });
});

// Terms docs/GLOSSARY.md tells product copy to avoid, plus the old panel name.
const AVOIDED_TERMS = /\b(sidebar|side bar|thread|conversation|bot|assistant|engine|asset sidebar)\b/i;

function layout(viewportWidth: number) {
  useShellStore.setState({
    chatsOpen: true,
    vaultsOpen: true,
    railView: "chats",
    vaultWidth: 288,
    viewportWidth,
    rightPanelWidth: 0,
  });
}

function renderShell() {
  return render(
    <AppShell
      middle={<div>open sessions here</div>}
      renderVaults={(placement) => <div>vault tree in the {placement}</div>}
    />,
  );
}

/** Every word the shell itself puts on screen or reads out, without the slots it hosts. */
function shellWords(root: HTMLElement): string[] {
  const words = new Set<string>();
  const slots = [...root.querySelectorAll("[data-cv-shell-slot]")];
  const inSlot = (el: Element) => slots.some((s) => s.contains(el));
  for (const el of root.querySelectorAll("*")) {
    if (inSlot(el)) continue;
    for (const attr of ["aria-label", "title"]) {
      const value = el.getAttribute(attr);
      if (value) words.add(value);
    }
    for (const node of el.childNodes) {
      const text = node.nodeType === Node.TEXT_NODE ? node.textContent?.trim() : "";
      if (text) words.add(text);
    }
  }
  return [...words].sort();
}

beforeEach(() => {
  localStorage.clear();
});

describe("AppShell on a wide window", () => {
  it("puts chats on the left, the open sessions in the middle and vaults on the right", () => {
    layout(1440);
    renderShell();
    const [chats, vaults] = screen.getAllByRole("complementary");
    expect(chats.getAttribute("aria-label")).toBe("Chats");
    expect(vaults.getAttribute("aria-label")).toBe("Vaults");
    const middle = screen.getByText("open sessions here");
    expect(chats.compareDocumentPosition(middle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(middle.compareDocumentPosition(vaults) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(within(chats).getByText("No chats yet")).toBeTruthy();
    expect(within(vaults).getByText("vault tree in the pane")).toBeTruthy();
    expect(chats.style.width).toBe("272px");
    expect(vaults.style.width).toBe("288px");
  });

  it("hides the chat list from its own header", () => {
    layout(1440);
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Hide chats" }));
    expect(screen.queryByRole("complementary", { name: "Chats" })).toBeNull();
    expect(screen.getByRole("complementary", { name: "Vaults" })).toBeTruthy();
  });

  it("keeps the vault content mounted while the vault panel is hidden", () => {
    layout(1440);
    renderShell();
    act(() => useShellStore.getState().toggleVaults());
    expect(screen.queryByRole("complementary", { name: "Vaults" })).toBeNull();
    expect(screen.getByText("vault tree in the pane")).not.toBeVisible();
  });

  it("drags the vault panel wider from its left edge and saves the width", () => {
    layout(1440);
    renderShell();
    const handle = screen.getByRole("separator", { name: "Resize vaults" });
    fireEvent.mouseDown(handle, { clientX: 1152 });
    fireEvent.mouseMove(document, { clientX: 1052 });
    fireEvent.mouseUp(document, { clientX: 1052 });
    expect(screen.getByRole("complementary", { name: "Vaults" }).style.width).toBe("388px");
    expect(localStorage.getItem("conduit:vault-panel-width")).toBe("388");
  });
});

describe("AppShell account footer", () => {
  const accountFooters = () => document.querySelectorAll("[data-cv-account-footer]");

  it("sits at the bottom of the Chats pane on a wide window and nowhere else", () => {
    layout(1440);
    renderShell();
    expect(accountFooters()).toHaveLength(1);
    expect(screen.getByRole("complementary", { name: "Chats" }).contains(accountFooters()[0])).toBe(true);
  });

  it("falls to the bottom of the Vaults pane while the Chats pane is hidden, so it stays in reach", () => {
    layout(1440);
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Hide chats" }));
    expect(accountFooters()).toHaveLength(1);
    const vaults = screen.getByRole("complementary", { name: "Vaults" });
    expect(vaults.contains(accountFooters()[0])).toBe(true);
    expect(vaults.querySelector("[data-cv-shell-slot]")!.contains(accountFooters()[0])).toBe(false);
  });

  it("is in the single rail on a narrow window, once", () => {
    layout(1024);
    renderShell();
    expect(accountFooters()).toHaveLength(1);
    expect(screen.getByRole("complementary", { name: "Chats and vaults" }).contains(accountFooters()[0])).toBe(true);
  });

  it("leaves the Vaults pane without it while the Chats pane is showing, even with Vaults hidden", () => {
    layout(1440);
    renderShell();
    act(() => useShellStore.getState().toggleVaults());
    expect(accountFooters()).toHaveLength(1);
  });
});

describe("AppShell on a narrow window", () => {
  it("folds chats and vaults into one rail on the left with a switch", () => {
    layout(1024);
    renderShell();
    const rail = screen.getByRole("complementary");
    expect(rail.getAttribute("aria-label")).toBe("Chats and vaults");
    const middle = screen.getByText("open sessions here");
    expect(rail.compareDocumentPosition(middle) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    const radios = within(rail).getAllByRole("radio");
    expect(radios.map((r) => [r.textContent, r.getAttribute("aria-checked")])).toEqual([
      ["Chats", "true"],
      ["Vaults", "false"],
    ]);
    expect(within(rail).getByText("No chats yet")).toBeVisible();
    expect(within(rail).getByText("vault tree in the rail")).not.toBeVisible();
  });

  it("switches the rail to vaults and back", () => {
    layout(1024);
    renderShell();
    fireEvent.click(screen.getByRole("radio", { name: "Vaults" }));
    expect(screen.getByText("vault tree in the rail")).toBeVisible();
    expect(screen.getByText("No chats yet")).not.toBeVisible();
    fireEvent.click(screen.getByRole("radio", { name: "Chats" }));
    expect(screen.getByText("No chats yet")).toBeVisible();
    expect(screen.getByText("vault tree in the rail")).not.toBeVisible();
  });

  it("drags the rail wider from its right edge, using the vault panel's width", () => {
    layout(1024);
    renderShell();
    fireEvent.mouseDown(screen.getByRole("separator", { name: "Resize vaults" }), { clientX: 288 });
    fireEvent.mouseUp(document, { clientX: 348 });
    expect(screen.getByRole("complementary").style.width).toBe("348px");
    expect(localStorage.getItem("conduit:vault-panel-width")).toBe("348");
  });

  it("hides the whole rail", () => {
    layout(1024);
    renderShell();
    fireEvent.click(screen.getByRole("button", { name: "Hide chats and vaults" }));
    expect(screen.queryAllByRole("complementary")).toEqual([]);
  });

  it("unfolds when the window grows", () => {
    layout(1024);
    renderShell();
    act(() => useShellStore.getState().setViewportWidth(1440));
    expect(screen.getAllByRole("complementary").map((p) => p.getAttribute("aria-label"))).toEqual(["Chats", "Vaults"]);
  });
});

describe("AppShell words", () => {
  it("uses the glossary's terms in the wide layout", () => {
    layout(1440);
    const { container } = renderShell();
    const words = shellWords(container);
    expect(words).toEqual([
      "All chats",
      "Chat list view",
      "Chats",
      "Chats with an agent show up here.",
      "Hide chats",
      "Home",
      "Knowledge",
      "Needs you",
      "New chat",
      "No chats yet",
      "Resize vaults",
      "Run chats on a timer",
      "Scheduled",
      "Search chats",
      "Settings",
      "Settings (Ctrl+,)",
      "Vaults",
    ]);
    for (const w of words) expect(w).not.toMatch(AVOIDED_TERMS);
  });

  it("uses the glossary's terms in the rail", () => {
    layout(1024);
    const { container } = renderShell();
    const words = shellWords(container);
    expect(words).toEqual([
      "All chats",
      "Chat list view",
      "Chats",
      "Chats and vaults",
      "Chats with an agent show up here.",
      "Hide chats and vaults",
      "Home",
      "Knowledge",
      "Needs you",
      "New chat",
      "No chats yet",
      "Resize vaults",
      "Run chats on a timer",
      "Scheduled",
      "Search chats",
      "Settings",
      "Settings (Ctrl+,)",
      "Show in this panel",
      "Vaults",
    ]);
    for (const w of words) expect(w).not.toMatch(AVOIDED_TERMS);
  });
});
