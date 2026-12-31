import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { WebTabInfo } from "../../../../stores/webTabStore";
import WebSubTabBar from "../WebSubTabBar";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => ({ lastTab: false })));
vi.mock("../../../../lib/electron", () => ({ invoke, listen: vi.fn(async () => () => undefined), listenSync: vi.fn(() => () => undefined) }));

const tab = (id: string, title: string): WebTabInfo => ({ id, title, url: `https://${id}.example.test/`, isLoading: false, canGoBack: false, canGoForward: false, isSecure: true, favicon: null, faviconImage: null, certWarning: null });
const TABS = [tab("a", "Status"), tab("b", ""), tab("c", "Reports")];

beforeEach(() => {
  invoke.mockClear();
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("WebSubTabBar", () => {
  it("is there from the second page on", () => {
    const { container, rerender } = render(<WebSubTabBar sessionId="s1" tabs={TABS.slice(0, 1)} activeTabId="a" />);
    expect(container).toBeEmptyDOMElement();
    rerender(<WebSubTabBar sessionId="s1" tabs={TABS} activeTabId="a" />);
    expect(screen.getAllByRole("tab").map((el) => el.textContent)).toEqual(["Status", "b.example.test", "Reports"]);
    expect(screen.getByRole("tab", { selected: true })).toHaveTextContent("Status");
  });

  it("switches to a page and closes one", () => {
    render(<WebSubTabBar sessionId="s1" tabs={TABS} activeTabId="a" />);
    fireEvent.click(screen.getByRole("button", { name: "Reports" }));
    expect(invoke).toHaveBeenCalledWith("web_session_switch_tab", { sessionId: "s1", tabId: "c" });
    invoke.mockClear();
    fireEvent.click(screen.getAllByRole("button", { name: "Close tab" })[1]);
    expect(invoke.mock.calls).toEqual([["web_session_close_tab", { sessionId: "s1", tabId: "b" }]]);
  });

  it("shrinks many pages inside the row that scrolls, each keeping its drawing and close button, with New tab beside it", () => {
    const many = Array.from({ length: 14 }, (_, i) => tab(`p${i}`, `Page number ${i} with a long title`));
    render(<WebSubTabBar sessionId="s1" tabs={many} activeTabId="p13" />);
    const list = screen.getByRole("tablist", { name: "Pages of this session" });
    const tabs = screen.getAllByRole("tab");
    expect(tabs).toHaveLength(14);
    for (const el of tabs) {
      expect(el.parentElement).toBe(list.firstElementChild);
      expect(el).not.toHaveClass("shrink-0");
      expect(el.querySelector("svg")).not.toBeNull();
      expect(el.querySelector('button[aria-label="Close tab"]')).not.toBeNull();
    }
    expect(list).not.toContainElement(screen.getByRole("button", { name: "New tab" }));
  });

  it("moves a page by dragging it onto another", () => {
    const { container } = render(<WebSubTabBar sessionId="s1" tabs={TABS} activeTabId="a" />);
    const [first, , last] = screen.getAllByRole("tab");
    const dataTransfer = { setData: vi.fn(), effectAllowed: "", dropEffect: "" };
    fireEvent.dragStart(first, { dataTransfer });
    fireEvent.dragOver(last, { dataTransfer });
    expect(container.querySelector("[data-drop-target]")).toBe(last);
    fireEvent.drop(last, { dataTransfer });
    expect(invoke).toHaveBeenCalledWith("web_session_reorder_tab", { sessionId: "s1", fromIndex: 0, toIndex: 2 });
    expect(container.querySelector("[data-drop-target]")).toBeNull();
  });
});
