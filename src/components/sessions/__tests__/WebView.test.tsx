import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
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
  const WARNING = "Your connection is not private";
  const TAB = "tab-1";

  const calls = () => invoke.mock.calls.map(([command]) => command);
  /** Whether the page is over the window: what the last call that shows or hides it did. */
  const pageOnScreen = () => {
    const placed = calls().filter((c) => /^web_session_(show|hide|create_webview|capture_and_hide)$/.test(c));
    return ["web_session_show", "web_session_create_webview"].includes(placed[placed.length - 1]);
  };

  function fromMain(event: string, payload: Record<string, unknown>) {
    for (const handler of listeners.get(event) ?? []) handler({ payload: { sessionId: "s1", ...payload } });
  }
  const certError = (tabId = TAB) => fromMain("web:cert-error", { tabId, url: "https://router.example.lan/", error: "ERR_CERT", issuer: "x", subject: "x" });

  async function openPage() {
    invoke.mockImplementation(async (command) => (command === "web_session_get_tabs" ? { tabs: [], activeTabId: null } : null));
    const view = render(<WebView sessionId="s1" isActive />);
    await waitFor(() => expect(calls()).toContain("web_session_show"));
    return view;
  }
  async function openWithWarning() {
    const view = await openPage();
    await act(async () => certError());
    expect(screen.getByText(WARNING)).toBeInTheDocument();
    return view;
  }

  it("hides the page under the warning", async () => {
    await openWithWarning();

    expect(pageOnScreen()).toBe(false);
  });

  it("keeps the page hidden when a show was still on its way", async () => {
    let positioned = () => {};
    invoke.mockImplementation(async (command) => {
      if (command === "web_session_update_position") await new Promise<void>((done) => (positioned = done));
      return command === "web_session_get_tabs" ? { tabs: [], activeTabId: null } : null;
    });
    render(<WebView sessionId="s1" isActive />);
    await waitFor(() => expect(calls()).toContain("web_session_update_position"));
    expect(calls()).not.toContain("web_session_show");

    // The show runs after the warning has arrived and before React has drawn it.
    await act(async () => {
      certError();
      positioned();
      await vi.waitFor(() => expect(calls()).toContain("web_session_show"));
    });

    expect(screen.getByText(WARNING)).toBeInTheDocument();
    expect(pageOnScreen()).toBe(false);
  });

  it("shows the page again once the user goes on", async () => {
    await openWithWarning();

    await act(async () => void fireEvent.click(screen.getByRole("button", { name: "Proceed anyway" })));

    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    await waitFor(() => expect(pageOnScreen()).toBe(true));
    expect(calls()).toContain("web_session_accept_cert");
    expect(calls().lastIndexOf("web_session_show")).toBeGreaterThan(calls().indexOf("web_session_accept_cert"));
  });

  it("keeps the warning uncovered when the user leaves the tab and returns", async () => {
    const { rerender } = await openWithWarning();
    const shows = calls().filter((c) => c === "web_session_show").length;

    await act(async () => rerender(<WebView sessionId="s1" isActive={false} />));
    await act(async () => rerender(<WebView sessionId="s1" isActive />));

    expect(screen.getByText(WARNING)).toBeInTheDocument();
    expect(calls().filter((c) => c === "web_session_show")).toHaveLength(shows);
    expect(pageOnScreen()).toBe(false);
  });

  it("takes the warning down and shows the page when that tab has loaded another one", async () => {
    await openWithWarning();

    await act(async () => fromMain("web:cert-error-cleared", { tabId: TAB }));

    expect(screen.queryByText(WARNING)).not.toBeInTheDocument();
    await waitFor(() => expect(pageOnScreen()).toBe(true));
  });

  it.each([
    { whose: "another tab", payload: { tabId: "tab-2" } },
    { whose: "another session", payload: { sessionId: "s2", tabId: TAB } },
  ])("keeps the warning when the one of $whose is over", async ({ payload }) => {
    await openWithWarning();

    await act(async () => fromMain("web:cert-error-cleared", payload));

    expect(screen.getByText(WARNING)).toBeInTheDocument();
    expect(pageOnScreen()).toBe(false);
  });
});
