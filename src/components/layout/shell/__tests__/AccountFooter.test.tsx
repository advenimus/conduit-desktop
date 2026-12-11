import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/openHome", () => ({ openHome: vi.fn() }));
vi.mock("../../../../lib/openDashboard", () => ({ openKnowledgeView: vi.fn() }));

import AccountFooter from "../AccountFooter";
import { useAuthStore } from "../../../../stores/authStore";
import { openHome } from "../../../../lib/openHome";
import { openKnowledgeView } from "../../../../lib/openDashboard";

function setup(mode: "authenticated" | "cached" | "local") {
  useAuthStore.setState({
    user: mode === "local" ? null : ({ id: "u1", email: "ops@example.com" } as never),
    authMode: mode,
    signOut: vi.fn(async () => undefined),
  } as never);
  return render(<AccountFooter />);
}

const footer = () => document.querySelector("[data-cv-account-footer]") as HTMLElement;
const buttonsIn = (el: HTMLElement) => [...el.querySelectorAll("button")];
const describeButton = (b: HTMLButtonElement) => ({
  text: b.textContent?.trim() || undefined,
  title: b.getAttribute("title") ?? undefined,
  aria: b.getAttribute("aria-label") ?? undefined,
});

beforeEach(() => {
  vi.stubGlobal("electron", { invoke: vi.fn(async () => null), on: vi.fn(() => () => undefined) });
});

afterEach(() => {
  vi.unstubAllGlobals();
});

describe("AccountFooter", () => {
  it("is a divided block holding Home, Knowledge and Settings, then the account row with the email and Sign Out", () => {
    setup("authenticated");
    expect(footer().className).toContain("border-t");
    expect(footer().className).toContain("border-divider");
    const [tools, account] = [...footer().children] as HTMLElement[];
    expect(tools.className).toContain("h-8");
    expect(buttonsIn(tools).map(describeButton)).toEqual([
      { title: "Home", aria: "Home", text: undefined },
      { title: "Knowledge", aria: "Knowledge", text: undefined },
      { title: "Settings (Ctrl+,)", aria: "Settings", text: undefined },
    ]);
    expect(account.className).toContain("h-8");
    expect(account.className).toContain("border-t");
    expect(buttonsIn(account).map(describeButton)).toEqual([
      { text: "ops@example.com", title: "Account Settings", aria: undefined },
      { title: "Sign Out", aria: "Sign Out", text: undefined },
    ]);
  });

  it("goes to Home and Knowledge from their buttons", () => {
    setup("authenticated");
    fireEvent.click(screen.getByRole("button", { name: "Home" }));
    fireEvent.click(screen.getByRole("button", { name: "Knowledge" }));
    expect(openHome).toHaveBeenCalledTimes(1);
    expect(openKnowledgeView).toHaveBeenCalledTimes(1);
  });

  it("opens Settings from the gear and Settings > Account from the email", () => {
    setup("authenticated");
    const details: unknown[] = [];
    const record = (e: Event) => details.push((e as CustomEvent).detail ?? null);
    document.addEventListener("conduit:settings", record);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    fireEvent.click(screen.getByRole("button", { name: "ops@example.com" }));
    document.removeEventListener("conduit:settings", record);
    expect(details).toEqual([null, { tab: "account" }]);
  });

  it("asks what Sign Out does before signing out, and stays signed in when declined", () => {
    setup("authenticated");
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    expect(screen.getByRole("heading", { name: "Sign out of Conduit?" })).toBeTruthy();
    expect(screen.getByText(/Open vaults lock and agents lose access/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }));
    expect(screen.queryByRole("heading", { name: "Sign out of Conduit?" })).toBeNull();
    expect(useAuthStore.getState().signOut).not.toHaveBeenCalled();
  });

  it("signs out after Sign out is chosen in the question", async () => {
    setup("authenticated");
    fireEvent.click(screen.getByRole("button", { name: "Sign Out" }));
    await act(async () => {
      fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    });
    expect(useAuthStore.getState().signOut).toHaveBeenCalledTimes(1);
  });

  it("cached mode: the offline badge follows the email", () => {
    setup("cached");
    const email = within(footer()).getByRole("button", { name: "ops@example.com" });
    const badge = within(footer()).getByText("offline");
    expect(email.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(badge.className).toContain("text-warning");
  });

  it("local mode: the sign-in link replaces the account row", () => {
    setup("local");
    const [, account] = [...footer().children] as HTMLElement[];
    expect(buttonsIn(account).map((b) => b.textContent?.trim())).toEqual(["Sign in to start a free Pro trial"]);
    expect(within(footer()).queryByRole("button", { name: "Sign Out" })).toBeNull();
  });
});
