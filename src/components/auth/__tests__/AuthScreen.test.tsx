import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent } from "@testing-library/react";
import AuthScreen from "../AuthScreen";
import { useAuthStore } from "../../../stores/authStore";

const openLogin = vi.fn();
const openSignup = vi.fn();
const enterLocalMode = vi.fn();

beforeEach(() => {
  useAuthStore.setState({ openLogin, openSignup, enterLocalMode, error: null });
});

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

const button = (name: string) => screen.getByRole("button", { name });

describe("AuthScreen", () => {
  it("keeps the controls of shot 00 in their order", () => {
    render(<AuthScreen />);
    expect(screen.getByRole("heading", { level: 1 }).textContent).toBe("Conduit");
    expect(screen.getAllByRole("button").map((b) => b.textContent)).toEqual([
      "Sign in",
      "Create account",
      "Continue without signing in",
    ]);
  });

  it("titles the screen in text-display in one centred 360 column on the page, with no card around the actions", () => {
    const { container } = render(<AuthScreen />);
    expect(screen.getByRole("heading", { level: 1 }).className).toContain("text-display");
    expect((container.firstChild as HTMLElement).className).toContain("bg-sheet");
    expect(container.querySelector(".max-w-90")).toHaveClass("text-center");
    expect(container.querySelector(".border-card-border, .bg-sidebar, .rounded-2xl")).toBeNull();
  });

  it("has one primary action and the others as text buttons", () => {
    render(<AuthScreen />);
    const signIn = button("Sign in");
    expect(signIn).toHaveAttribute("data-cv-text-button");
    expect(signIn.className).toContain("h-control-lg");
    expect(signIn.className).toContain("bg-btn-primary");
    expect(signIn.className).toContain("w-full");
    expect(button("Create account").className).toContain("text-link");
    const local = button("Continue without signing in").className;
    expect(local).toContain("text-ink-secondary");
    expect(local).toContain("hover:text-ink");
    expect(local).not.toMatch(/(^|\s)\S+!(\s|$)/);
    expect(local).not.toContain("text-link");
  });

  it("says the trial in one muted line, with no icon row", () => {
    const { container } = render(<AuthScreen />);
    expect(screen.getByText("New accounts start with a 30-day free trial of Pro")).toHaveClass("text-meta", "text-ink-muted");
    expect(container.querySelectorAll("svg")).toHaveLength(0);
  });

  it("wires each action to the auth store", () => {
    render(<AuthScreen />);
    fireEvent.click(button("Create account"));
    expect(openSignup).toHaveBeenCalledTimes(1);
    cleanup();

    render(<AuthScreen />);
    fireEvent.click(button("Continue without signing in"));
    expect(enterLocalMode).toHaveBeenCalledTimes(1);

    fireEvent.click(button("Sign in"));
    expect(openLogin).toHaveBeenCalledTimes(1);
  });

  it("waits for the browser after Sign in and can open it again", () => {
    render(<AuthScreen />);
    fireEvent.click(button("Sign in"));
    expect(screen.getByText("Finish signing in in your browser")).toBeInTheDocument();
    const again = button("Open browser again");
    expect(again.className).toContain("text-link");
    fireEvent.click(again);
    expect(openLogin).toHaveBeenCalledTimes(2);
  });

  it("shows an error as a danger callout the harness can read", () => {
    useAuthStore.setState({ error: "Sign-in failed" });
    render(<AuthScreen />);
    const message = screen.getByText("Sign-in failed");
    expect(message).toHaveAttribute("data-cv-error");
    expect(message.closest(".bg-danger-bg")).not.toBeNull();
  });
});
