import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { CertWarning, WebTabInfo } from "../../../stores/webTabStore";
import WebView from "../WebView";

const invoke = vi.hoisted(() => vi.fn(async (_command: string, _args?: unknown): Promise<unknown> => null));
type Handler = (event: { payload: unknown }) => void;
const { listeners, listen } = vi.hoisted(() => {
  const listeners = new Map<string, Set<(event: { payload: unknown }) => void>>();
  const listen = (event: string, handler: (event: { payload: unknown }) => void) => {
    const handlers = listeners.get(event) ?? new Set();
    listeners.set(event, handlers.add(handler));
    return () => void handlers.delete(handler);
  };
  return { listeners, listen };
});
vi.mock("../../../lib/electron", () => ({ invoke, listen: async (event: string, handler: Handler) => listen(event, handler), listenSync: listen }));

beforeEach(() => {
  vi.stubGlobal("electron", { on: () => () => undefined, invoke: async () => null });
  vi.stubGlobal("ResizeObserver", class { observe() {} unobserve() {} disconnect() {} });
  vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue(new DOMRect(0, 0, 800, 600));
  vi.spyOn(console, "error").mockImplementation(() => undefined);
});
afterEach(() => {
  cleanup();
  listeners.clear();
  invoke.mockReset();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("says why a page could not be shown, without the word Error in front", async () => {
  invoke.mockImplementation(async (command) => {
    if (command === "web_session_create_webview") throw new Error("The page view could not be created");
    return null;
  });
  render(<WebView sessionId="s1" />);
  expect(await screen.findByText("The page view could not be created")).toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Retry" })).toBeInTheDocument();
});

describe("a site with an untrusted certificate", () => {
  const TITLE = "Your connection is not private";
  const WARNING: CertWarning = { id: "w1", url: "https://router.example.lan/", error: "ERR_CERT", issuer: "x", subject: "x" };
  const tab = (id: string, certWarning: CertWarning | null = null): WebTabInfo => ({
    id, url: `https://${id}.example.lan/`, title: id, favicon: null, faviconImage: null, isLoading: false, canGoBack: false, canGoForward: false, isSecure: true, certWarning,
  });
  type TabList = { tabs: WebTabInfo[]; activeTabId: string };
  const list = (...tabs: WebTabInfo[]): TabList => ({ tabs, activeTabId: tabs[0].id });

  /** What the main process holds: it answers with this, and sends it when it changes. */
  let held: TabList;
  const change = (next: TabList) =>
    act(async () => {
      held = next;
      for (const handler of listeners.get("web:tab-list-changed") ?? []) handler({ payload: { sessionId: "s1", ...next } });
    });
  const called = (command: string) => invoke.mock.calls.filter(([c]) => c === command);
  const shows = () => called("web_session_show").length;
  const warningUp = () => screen.queryByText(TITLE) !== null;

  beforeEach(() => {
    held = list(tab("router"));
    invoke.mockImplementation(async (command) => (command === "web_session_get_tabs" ? held : null));
  });

  async function openPage() {
    const view = render(<WebView sessionId="s1" isActive />);
    await waitFor(() => expect(shows()).toBe(1));
    return view;
  }
  async function openWithWarning() {
    const view = await openPage();
    await change(list(tab("router", WARNING)));
    expect(warningUp()).toBe(true);
    return view;
  }

  it("shows the warning, then the page again once the user goes on in that tab", async () => {
    await openWithWarning();
    expect(shows()).toBe(1);

    fireEvent.click(screen.getByRole("button", { name: "Proceed anyway" }));
    expect(called("web_session_accept_cert")).toEqual([["web_session_accept_cert", { sessionId: "s1", tabId: "router", warningId: "w1" }]]);
    await change(list(tab("router")));

    expect(warningUp()).toBe(false);
    await waitFor(() => expect(shows()).toBe(2));
  });

  it("goes on past the warning on screen, not the one it took the place of", async () => {
    await openWithWarning();
    await change(list(tab("router", { ...WARNING, id: "w2", url: "https://status.example.lan/" })));

    fireEvent.click(screen.getByRole("button", { name: "Proceed anyway" }));

    expect(called("web_session_accept_cert")).toEqual([["web_session_accept_cert", { sessionId: "s1", tabId: "router", warningId: "w2" }]]);
  });

  it("does not show the page of a tab drawn anew before it knows whether a warning is up", async () => {
    held = list(tab("router", WARNING));
    let answer = () => {};
    const asked = new Promise<void>((done) => (answer = done));
    invoke.mockImplementation(async (command) => {
      if (command !== "web_session_get_tabs") return null;
      await asked;
      return held;
    });
    render(<WebView sessionId="s1" isActive />);
    await waitFor(() => expect(screen.queryByText("Loading web session...")).not.toBeInTheDocument());
    expect(called("web_session_create_webview")).toHaveLength(1);

    await act(async () => answer());

    expect(warningUp()).toBe(true);
    expect(shows()).toBe(0);
  });

  it("keeps the warning when its tab moves to another pane", async () => {
    const { unmount } = await openWithWarning();

    unmount();
    render(<WebView sessionId="s1" isActive />);

    expect(await screen.findByText(TITLE)).toBeInTheDocument();
    await waitFor(() => expect(called("web_session_create_webview")).toHaveLength(2));
    expect(shows()).toBe(1);
  });

  it("keeps the page hidden when the user leaves the session and returns", async () => {
    const { rerender } = await openWithWarning();

    await act(async () => rerender(<WebView sessionId="s1" isActive={false} />));
    await act(async () => rerender(<WebView sessionId="s1" isActive />));

    expect(warningUp()).toBe(true);
    expect(shows()).toBe(1);
  });

  it("has no old picture of the page over a warning that came up while the user was in another session", async () => {
    const picture = `data:image/png;base64,${"A".repeat(200)}`;
    invoke.mockImplementation(async (command) => {
      if (command === "web_session_capture_page") return picture;
      return command === "web_session_get_tabs" ? held : null;
    });
    const { container, rerender } = await openPage();
    const pictures = () => [...container.querySelectorAll("img")].filter((img) => img.src === picture);
    await act(async () => rerender(<WebView sessionId="s1" isActive={false} />));
    await waitFor(() => expect(pictures()).toHaveLength(1));

    await change(list(tab("router", WARNING)));
    await act(async () => rerender(<WebView sessionId="s1" isActive />));

    expect(warningUp()).toBe(true);
    expect(pictures()).toEqual([]);
  });

  it("does not show the page when a show was still on its way", async () => {
    let positioned = () => {};
    invoke.mockImplementation(async (command) => {
      if (command === "web_session_update_position") await new Promise<void>((done) => (positioned = done));
      return command === "web_session_get_tabs" ? held : null;
    });
    render(<WebView sessionId="s1" isActive />);
    await waitFor(() => expect(called("web_session_update_position")).toHaveLength(1));

    await change(list(tab("router", WARNING)));
    await act(async () => positioned());

    expect(warningUp()).toBe(true);
    expect(shows()).toBe(0);
  });

  it("warns only in the tab it is about", async () => {
    await openWithWarning();

    await change({ tabs: [tab("router", WARNING), tab("status")], activeTabId: "status" });
    expect(warningUp()).toBe(false);
    await waitFor(() => expect(shows()).toBe(2));

    await change({ tabs: [tab("router", WARNING), tab("status")], activeTabId: "router" });
    expect(warningUp()).toBe(true);
    expect(shows()).toBe(2);
  });

  it("shows the next tab's page when the one with the warning is closed", async () => {
    await openWithWarning();
    await change({ tabs: [tab("router", WARNING), tab("status")], activeTabId: "router" });

    await change(list(tab("status")));

    expect(warningUp()).toBe(false);
    await waitFor(() => expect(shows()).toBe(2));
  });

  it("takes no notice of another session's tabs", async () => {
    await openWithWarning();

    await act(async () => {
      for (const handler of listeners.get("web:tab-list-changed") ?? []) handler({ payload: { sessionId: "s2", ...list(tab("router")) } });
    });

    expect(warningUp()).toBe(true);
  });
});
