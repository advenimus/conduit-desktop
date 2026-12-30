import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { render, screen, fireEvent, cleanup, act } from "@testing-library/react";
import WhatsNewDialog from "../WhatsNewDialog";
import type { ReleaseEntry } from "../../../types/whats-new";
import { clickScrim, closeButton, pressEscape, topPanel } from "../../common/__tests__/dialogClose";
import { RESOLVED_THEME_EVENT } from "../../../lib/appearance/useAppearance";

const notes = vi.hoisted(() => ({ value: { releases: [] as ReleaseEntry[], loading: false, error: null as string | null, retry: () => {} } }));
vi.mock("../useReleaseNotes", () => ({
  useReleaseNotes: () => notes.value,
  getMediaUrl: (release: { version: string }, mode: string) => `media/${release.version}-${mode}.gif`,
}));

const RELEASES: ReleaseEntry[] = [
  { version: "2.0.0", date: "2026-09-28", title: "A Fresh Look", summary: "Cleaner look", highlights: [{ text: "**Refreshed tabs**: compact", category: "improvement" }], hasMedia: false },
  { version: "1.9.0", date: "2026-08-01", title: "Older", summary: "Older summary", highlights: [{ text: "See [Settings](conduit://settings/appearance)" }], hasMedia: false },
];

beforeEach(() => {
  vi.useFakeTimers();
  notes.value = { releases: RELEASES, loading: false, error: null, retry: vi.fn() };
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe("WhatsNewDialog", () => {
  it("keeps the release card: one pager at the top, title, highlights and Done, no dots", () => {
    render(<WhatsNewDialog onClose={() => {}} />);
    const panel = topPanel();
    expect(panel).toHaveStyle({ maxWidth: "896px" });
    expect(screen.getByTitle("Previous version")).toBeDisabled();
    expect(screen.getByTitle("Next version")).toBeEnabled();
    expect(panel).toHaveTextContent("1 of 2");
    expect(screen.queryByRole("button", { name: /Go to release/ })).toBeNull();
    expect(screen.getByText("A Fresh Look")).toBeInTheDocument();
    expect(panel).toHaveTextContent("v2.0.0");
    expect(screen.getByText("Refreshed tabs")).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Close" }).map((b) => b.textContent)).toEqual([""]);
    expect(screen.getByRole("button", { name: "Done" })).toHaveClass("bg-btn-primary");
    expect(panel.querySelector(".bg-info-fill, [class*='h-[480px]']")).toBeNull();
  });

  it("shows the release's capture in the window's mode", () => {
    notes.value = { ...notes.value, releases: [{ ...RELEASES[0], hasMedia: true }] };
    document.documentElement.classList.add("light");
    render(<WhatsNewDialog onClose={() => {}} />);
    expect(screen.getByAltText("A Fresh Look demo")).toHaveAttribute("src", "media/2.0.0-light.gif");
    document.documentElement.classList.remove("light");
  });

  it("pages with the arrow keys", () => {
    render(<WhatsNewDialog onClose={() => {}} />);
    fireEvent.keyDown(document.body, { key: "ArrowRight" });
    act(() => {
      vi.advanceTimersByTime(250);
    });
    expect(screen.getByText("Older")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Settings" })).toBeInTheDocument();
  });

  it("keeps the pager's buttons on while a version slides, so the keyboard stays on them", () => {
    notes.value = { ...notes.value, releases: [...RELEASES, { ...RELEASES[1], version: "1.8.0", title: "Oldest" }] };
    render(<WhatsNewDialog onClose={() => {}} />);
    const next = screen.getByTitle("Next version");
    next.focus();
    fireEvent.click(next);
    expect(next).toBeEnabled();
    act(() => void vi.advanceTimersByTime(250));
    expect(screen.getByText("Older")).toBeInTheDocument();
    expect(document.activeElement).toBe(next);
  });

  it("shows the next version at once with reduced motion", () => {
    vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === "(prefers-reduced-motion: reduce)", media: query, addEventListener() {}, removeEventListener() {} }));
    render(<WhatsNewDialog onClose={() => {}} />);
    fireEvent.click(screen.getByTitle("Next version"));
    expect(screen.getByText("Older")).toBeInTheDocument();
    vi.unstubAllGlobals();
  });

  it("slides in the time of the motion token, which is 0 with reduced motion", () => {
    render(<WhatsNewDialog onClose={() => {}} />);
    const sliding = screen.getByText("A Fresh Look").closest<HTMLElement>(".sticky")!;
    expect(sliding.style.transition).toContain("transform var(--c-motion-slide)");
    expect(sliding.style.transition).not.toMatch(/\d+ms/);
  });

  it("keeps one height for every version, so the pager does not move", () => {
    render(<WhatsNewDialog onClose={() => {}} />);
    const footer = screen.getByRole("button", { name: "Done" }).closest("[data-cv-dialog-footer]");
    expect(footer?.previousElementSibling).toHaveClass("h-102.5", "min-h-0");
  });

  it("opens links to web pages outside the app and shows every link underlined", () => {
    notes.value = { ...notes.value, releases: [{ ...RELEASES[0], highlights: [{ text: "Read [the guide](https://conduitdesktop.com/docs) or open [Settings](conduit://settings/general)" }] }] };
    render(<WhatsNewDialog onClose={() => {}} />);
    const page = screen.getByRole("link", { name: "the guide" });
    expect(page).toHaveAttribute("target", "_blank");
    expect(page).toHaveClass("underline");
    const opened = vi.fn();
    document.addEventListener("conduit:settings", opened);
    fireEvent.click(screen.getByRole("button", { name: "Settings" }));
    document.removeEventListener("conduit:settings", opened);
    expect(opened.mock.calls[0][0].detail).toEqual({ tab: "general" });
    expect(screen.getByRole("button", { name: "Settings" })).toHaveClass("underline");
  });

  it("shows the loading and the unavailable states with their texts", () => {
    notes.value = { releases: [], loading: true, error: null, retry: vi.fn() };
    const { rerender } = render(<WhatsNewDialog onClose={() => {}} />);
    expect(topPanel()).toHaveTextContent("Loading release notes...");
    notes.value = { releases: [], loading: false, error: "Offline", retry: vi.fn() };
    rerender(<WhatsNewDialog onClose={() => {}} />);
    expect(topPanel()).toHaveTextContent("Release notes unavailable");
    fireEvent.click(screen.getByRole("button", { name: "Retry" }));
    expect(notes.value.retry).toHaveBeenCalledTimes(1);
  });

  it("closes on Escape, a scrim click and its close button (3.12.1)", () => {
    const onClose = vi.fn();
    render(<WhatsNewDialog onClose={onClose} />);
    pressEscape();
    expect(onClose).toHaveBeenCalledTimes(1);
    clickScrim();
    expect(onClose).toHaveBeenCalledTimes(2);
    fireEvent.click(closeButton() as HTMLButtonElement);
    expect(onClose).toHaveBeenCalledTimes(3);
  });
});

/** The system's motion setting, which the person can switch while the dialog is open. */
function motionSetting(reduce: boolean) {
  const listeners = new Set<() => void>();
  let reduced = reduce;
  vi.stubGlobal("matchMedia", (query: string) => ({
    get matches() {
      return reduced && query === "(prefers-reduced-motion: reduce)";
    },
    media: query,
    addEventListener: (_: string, changed: () => void) => listeners.add(changed),
    removeEventListener: (_: string, changed: () => void) => listeners.delete(changed),
  }));
  return (next: boolean) => act(() => {
    reduced = next;
    listeners.forEach((changed) => changed());
  });
}

describe("WhatsNewDialog's capture and reduced motion", () => {
  const drawImage = vi.fn();
  const NAME = "A Fresh Look demo";

  beforeEach(() => {
    drawImage.mockClear();
    vi.spyOn(HTMLCanvasElement.prototype, "getContext").mockReturnValue({ drawImage } as unknown as ReturnType<HTMLCanvasElement["getContext"]>);
    notes.value = { ...notes.value, releases: [{ ...RELEASES[0], hasMedia: true }] };
  });

  afterEach(() => {
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    document.documentElement.classList.remove("light");
  });

  /** The file arrives: jsdom loads no pictures itself. */
  function arrive() {
    const file = screen.getByAltText<HTMLImageElement>(NAME);
    Object.defineProperty(file, "naturalWidth", { value: 872 });
    Object.defineProperty(file, "naturalHeight", { value: 490 });
    fireEvent.load(file);
    return file;
  }

  it("plays the capture for a person who asked for no less motion", () => {
    motionSetting(false);
    render(<WhatsNewDialog onClose={() => {}} />);
    const file = arrive();
    expect(screen.getByRole("img", { name: NAME })).toBe(file);
    expect(file).toBeVisible();
    expect(drawImage).not.toHaveBeenCalled();
  });

  it("shows only the capture's first picture, still, with reduced motion", () => {
    motionSetting(true);
    render(<WhatsNewDialog onClose={() => {}} />);
    expect(screen.getByAltText(NAME)).not.toBeVisible();
    expect(screen.queryByRole("img", { name: NAME })).toBeNull();
    const file = arrive();
    const still = screen.getByRole<HTMLCanvasElement>("img", { name: NAME });
    expect(still).toBeInstanceOf(HTMLCanvasElement);
    expect([still.width, still.height]).toEqual([872, 490]);
    expect(drawImage).toHaveBeenCalledExactlyOnceWith(file, 0, 0);
    expect(file).not.toBeVisible();
  });

  it("stops and starts the capture as the setting changes under the open dialog", () => {
    const ask = motionSetting(false);
    render(<WhatsNewDialog onClose={() => {}} />);
    const file = arrive();
    ask(true);
    expect(screen.getByRole("img", { name: NAME })).toBeInstanceOf(HTMLCanvasElement);
    expect(drawImage).toHaveBeenLastCalledWith(file, 0, 0);
    expect(file).not.toBeVisible();
    ask(false);
    expect(screen.getByRole("img", { name: NAME })).toBe(file);
    expect(file).toBeVisible();
  });

  it("draws the other mode's picture when the window turns light or dark", () => {
    motionSetting(true);
    render(<WhatsNewDialog onClose={() => {}} />);
    arrive();
    act(() => {
      document.documentElement.classList.add("light");
      document.dispatchEvent(new CustomEvent(RESOLVED_THEME_EVENT));
    });
    expect(screen.queryByRole("img", { name: NAME })).toBeNull();
    const light = arrive();
    expect(light).toHaveAttribute("src", "media/2.0.0-light.gif");
    expect(drawImage).toHaveBeenLastCalledWith(light, 0, 0);
    expect(screen.getByRole("img", { name: NAME })).toBeInstanceOf(HTMLCanvasElement);
  });

  it("leaves the picture out when its file cannot be had, still or playing", () => {
    motionSetting(true);
    render(<WhatsNewDialog onClose={() => {}} />);
    fireEvent.error(screen.getByAltText(NAME));
    expect(screen.queryByAltText(NAME)).toBeNull();
    expect(screen.queryByRole("img", { name: NAME })).toBeNull();
    expect(screen.getByText("A Fresh Look")).toBeInTheDocument();
  });
});
