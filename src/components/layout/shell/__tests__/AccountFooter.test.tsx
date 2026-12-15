import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

vi.mock("../../../../lib/openDashboard", () => ({ openKnowledgeView: vi.fn() }));

import AccountFooter from "../AccountFooter";
import { useAuthStore } from "../../../../stores/authStore";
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
  it("is one 32px band under a hairline, level with the vault footer: the email, then Knowledge and Settings (Home is a pinned tab), then Sign Out", () => {
    setup("authenticated");
    expect(footer().className).toContain("border-t");
    expect(footer().className).toContain("border-divider");
    expect(footer().className).toContain("h-8");
    expect(footer().querySelectorAll(".border-t")).toHaveLength(0);
    expect(buttonsIn(footer()).map(describeButton)).toEqual([
      { text: "ops@example.com", title: "Account settings", aria: undefined },
      { title: "Knowledge", aria: "Knowledge", text: undefined },
      { title: "Settings (Ctrl+,)", aria: "Settings", text: undefined },
      { title: "Sign out", aria: "Sign out", text: undefined },
    ]);
  });

  it("goes to Knowledge from its button and has no Home button", () => {
    setup("authenticated");
    fireEvent.click(screen.getByRole("button", { name: "Knowledge" }));
    expect(openKnowledgeView).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("button", { name: "Home" })).toBeNull();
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

  it("asks what Sign out does before signing out, and stays signed in when declined", () => {
    setup("authenticated");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    expect(screen.getByRole("heading", { name: "Sign out of Conduit?" })).toBeTruthy();
    expect(screen.getByText(/Open vaults lock and agents lose access/)).toBeTruthy();
    fireEvent.click(screen.getByRole("button", { name: "Stay signed in" }));
    expect(screen.queryByRole("heading", { name: "Sign out of Conduit?" })).toBeNull();
    expect(useAuthStore.getState().signOut).not.toHaveBeenCalled();
  });

  it("signs out after Sign out is chosen in the question", async () => {
    setup("authenticated");
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await act(async () => {
      fireEvent.click(within(screen.getByRole("dialog")).getByRole("button", { name: "Sign out" }));
    });
    expect(useAuthStore.getState().signOut).toHaveBeenCalledTimes(1);
  });

  it("cached mode: the offline badge follows the email", () => {
    setup("cached");
    const email = within(footer()).getByRole("button", { name: "ops@example.com" });
    const badge = within(footer()).getByText("Offline");
    expect(email.compareDocumentPosition(badge) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(badge.className).toContain("text-warning");
  });

  it("local mode: the sign-in link takes the email's place", () => {
    setup("local");
    const account = footer().querySelector<HTMLElement>("[data-cv-account-line]")!;
    expect(buttonsIn(account).map((b) => b.textContent?.trim())).toEqual(["Sign in to start a free Pro trial"]);
    expect(within(footer()).queryByRole("button", { name: "Sign out" })).toBeNull();
  });

  it("local mode: the sign-in words truncate inside the link, which keeps them whole as its tooltip", () => {
    setup("local");
    const link = within(footer()).getByRole("button", { name: "Sign in to start a free Pro trial" });
    expect(link).toHaveAttribute("title", "Sign in to start a free Pro trial");
    expect(link).toHaveClass("min-w-0", "max-w-full");
    expect(link.querySelector("[data-cv-sign-in-label]")).toHaveClass("min-w-0", "truncate");
  });
});
