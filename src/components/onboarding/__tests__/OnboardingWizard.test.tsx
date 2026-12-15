import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, cleanup, fireEvent, act } from "@testing-library/react";
import OnboardingWizard from "../OnboardingWizard";
import { getStepsForTier } from "../onboarding-steps";
import { useAuthStore } from "../../../stores/authStore";

const invoke = vi.fn();
const freeSteps = getStepsForTier("free");

beforeEach(() => {
  vi.useFakeTimers();
  invoke.mockImplementation(async (cmd: string) => (cmd === "settings_get" ? { theme: "dark" } : undefined));
  vi.stubGlobal("electron", { platform: "darwin", invoke, on: vi.fn(() => () => {}), send: vi.fn(), removeListener: vi.fn() });
  useAuthStore.setState({ profile: null });
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

const button = (name: string) => screen.getByRole("button", { name });

function advance() {
  act(() => {
    vi.advanceTimersByTime(250);
  });
}

describe("OnboardingWizard tour content", () => {
  it("opens on the chat-first app with a real capture, and never calls it a connection manager", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    expect(freeSteps[0].title).toBe("What Conduit does");
    expect(JSON.stringify(freeSteps.map((s) => s.title))).not.toMatch(/Welcome/);
    expect(freeSteps[1].id).toBe("chats");
    expect(document.querySelector("img[src*='chat-start']")).not.toBeNull();
    expect(JSON.stringify(freeSteps)).not.toMatch(/connection manager|AI Assistant/i);
  });

  it("hides the Pro and Team steps for a user with no plan, as in local mode", () => {
    const ids = freeSteps.map((s) => s.id);
    expect(ids).not.toContain("your-phone");
    expect(ids).not.toContain("multi-device-sync");
    expect(ids).not.toContain("team-vaults");
  });
});

describe("OnboardingWizard", () => {
  it("is a plain typographic layout: no card, no icon tile, no fixed pixel height", () => {
    const { container } = render(<OnboardingWizard onComplete={() => {}} />);
    expect(container.querySelector(".bg-sidebar, .bg-selected, [class*='h-[']")).toBeNull();
    expect(container.querySelector("ul")!.className).toContain("list-disc");
  });

  it("titles each step in text-display", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    const title = screen.getByRole("heading", { level: 2 });
    expect(title.textContent).toBe(freeSteps[0].title);
    expect(title.className).toContain("text-display");
  });

  it("draws Next, Back and Get started as large primitive buttons", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    expect(screen.queryByRole("button", { name: "Back" })).toBeNull();
    const next = button("Next");
    expect(next).toHaveAttribute("data-cv-text-button");
    expect(next.className).toContain("h-control-lg");
    expect(next.className).toContain("bg-btn-primary");

    fireEvent.click(next);
    advance();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(freeSteps[1].title);
    const back = button("Back");
    expect(back.className).toContain("h-control-lg");
    expect(back.className).toContain("bg-(--c-btn-secondary-bg)");

    for (let i = 2; i < freeSteps.length; i++) {
      fireEvent.click(button("Next"));
      advance();
    }
    const start = button("Get started");
    expect(start.className).toContain("h-control-lg");
    expect(start.className).toContain("bg-btn-primary");
    expect(screen.queryByRole("button", { name: "Next" })).toBeNull();
  });

  it("keeps the footer order: Skip, the step dots, Back, then the forward action", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    fireEvent.click(button("Next"));
    advance();
    const names = screen.getAllByRole("button").map((b) => b.getAttribute("aria-label") ?? b.textContent);
    expect(names).toEqual([
      ...freeSteps.map((_, i) => `Go to step ${i + 1}`),
      "Skip",
      "Back",
      "Next",
    ]);
  });

  it("names the step dots and marks the current one", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    const current = button("Go to step 1");
    expect(current).toHaveAttribute("aria-current", "step");
    expect(current.querySelector("span")!.className).toContain("bg-ink");
    expect(current.className).not.toMatch(/bg-accent|transition-all/);
    fireEvent.click(button("Go to step 3"));
    advance();
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(freeSteps[2].title);
    expect(button("Go to step 3")).toHaveAttribute("aria-current", "step");
    expect(button("Go to step 1")).not.toHaveAttribute("aria-current");
  });

  it("saves onboarding_completed and finishes on Skip", async () => {
    const onComplete = vi.fn();
    render(<OnboardingWizard onComplete={onComplete} />);
    await act(async () => {
      fireEvent.click(button("Skip"));
    });
    expect(invoke).toHaveBeenCalledWith("settings_save", { settings: { theme: "dark", onboarding_completed: true } });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("still finishes when saving the setting fails", async () => {
    invoke.mockRejectedValue(new Error("disk full"));
    const onComplete = vi.fn();
    render(<OnboardingWizard onComplete={onComplete} />);
    await act(async () => {
      fireEvent.click(button("Skip"));
    });
    expect(onComplete).toHaveBeenCalledTimes(1);
  });

  it("labels each step with its tier in sentence case", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    const label = screen.getByText("Included");
    expect(label.className).toContain("text-meta");
    expect(label.className).not.toContain("uppercase");
  });
});

describe("OnboardingWizard for 0.19", () => {
  const ids = (tier: "free" | "pro" | "teams") => getStepsForTier(tier).map((s) => s.id);
  const text = (tier: "free" | "pro" | "teams") => getStepsForTier(tier).flatMap((s) => [s.title, s.description, ...s.details]).join("\n");

  it("teaches chats and approvals and trusted vaults to everyone, and the phone to Pro and up", () => {
    expect(ids("free")).toEqual(expect.arrayContaining(["chats", "trusted-vaults"]));
    expect(ids("free")).not.toContain("your-phone");
    expect(ids("pro")).toContain("your-phone");
  });

  it("no longer sells the old context-aware AI assistant, or talks about a socket protocol", () => {
    expect(ids("teams")).not.toContain("ai-assistant");
    expect(text("teams")).not.toMatch(/socket|Context-aware|Multiple AI engine/i);
  });

  it("names the three approval modes", () => {
    const chats = getStepsForTier("free").find((s) => s.id === "chats")!;
    expect(chats.details.join(" ")).toMatch(/Ask:.*Ask for changes:.*Full auto:/);
  });

  it("names Linux in the welcome step", () => {
    expect(text("teams")).toMatch(/macOS, Windows and Linux/);
  });

  it("shows no 'coming soon' placeholder for a step without a video", () => {
    render(<OnboardingWizard onComplete={() => {}} />);
    for (let i = 0; i < freeSteps.findIndex((s) => s.id === "chats"); i++) {
      fireEvent.click(button("Next"));
      advance();
    }
    expect(screen.getByRole("heading", { level: 2 }).textContent).toBe("Chats and approvals");
    expect(screen.queryByText(/coming soon/i)).toBeNull();
  });

  it("does not end the tour when Escape is pressed", () => {
    const onComplete = vi.fn();
    render(<OnboardingWizard onComplete={onComplete} />);
    fireEvent.keyDown(document, { key: "Escape" });
    expect(invoke).not.toHaveBeenCalledWith("settings_save", expect.anything());
    expect(onComplete).not.toHaveBeenCalled();
  });
});
