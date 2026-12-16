import { afterEach, describe, expect, it, vi } from "vitest";
import { act, cleanup, fireEvent, render } from "@testing-library/react";
import { RevealText } from "../RevealText";

function reducedMotion(on: boolean) {
  vi.stubGlobal("matchMedia", (query: string) => ({ matches: on && query === "(prefers-reduced-motion: reduce)", media: query, addEventListener() {}, removeEventListener() {} }));
}

// jsdom has no AnimationEvent, so React listens for the prefixed name there.
const animationEnd = (el: Element) => act(() => void fireEvent(el, new Event("webkitAnimationEnd", { bubbles: true })));

const title = (container: HTMLElement) => container.querySelector("[data-cv-title]") as HTMLElement;

function shown(text: string, reveal: boolean) {
  return <RevealText data-cv-title="" text={text} reveal={reveal} />;
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("RevealText", () => {
  it("shows its first text at once", () => {
    reducedMotion(false);
    const { container } = render(shown("Backup failure on db-01", true));
    expect(title(container).textContent).toBe("Backup failure on db-01");
    expect(title(container).hasAttribute("data-cv-title-reveal")).toBe(false);
  });

  it("fades the old text out, then brings the made text in word by word, left to right, and ends as plain text", () => {
    reducedMotion(false);
    const { container, rerender } = render(shown("Why did the nightly backup on db-01 fail", false));
    rerender(shown("Backup failure on db-01", true));
    const el = title(container);
    expect(el.getAttribute("data-cv-title-reveal")).toBe("out");
    expect(el.classList.contains("animate-title-out")).toBe(true);
    const old = el.querySelector("[aria-hidden]") as HTMLElement;
    expect(old.textContent).toBe("Why did the nightly backup on db-01 fail");
    expect(old.getAttribute("aria-hidden")).toBe("true");
    expect(el.querySelector(".sr-only")?.textContent).toBe("Backup failure on db-01");

    animationEnd(el);
    expect(el.getAttribute("data-cv-title-reveal")).toBe("in");
    const words = [...el.querySelectorAll<HTMLElement>(".animate-title-in")];
    expect(words.map((w) => w.textContent)).toEqual(["Backup", "failure", "on", "db-01"]);
    expect(el.textContent).toBe("Backup failure on db-01");
    const delays = words.map((w) => parseInt(w.style.animationDelay, 10));
    expect(delays).toEqual([...delays].sort((a, b) => a - b));
    expect(delays[0]).toBe(0);
    expect(delays[delays.length - 1]).toBeLessThanOrEqual(120);
    expect(el.classList.contains("animate-title-wipe")).toBe(true);
    expect(el.style.animationDuration).toBe(`calc(var(--c-motion-close) + ${delays[delays.length - 1]}ms)`);

    animationEnd(words[0]);
    expect(el.getAttribute("data-cv-title-reveal")).toBe("in");
    animationEnd(words[words.length - 1]);
    expect(el.hasAttribute("data-cv-title-reveal")).toBe(false);
    expect(el.children).toHaveLength(0);
    expect(el.className).toBe("");
    expect(el.style.animationDuration).toBe("");
    expect(el.textContent).toBe("Backup failure on db-01");
  });

  it("holds the screen-reader copy of the new text in the playing box, which is positioned so it clips that copy", () => {
    reducedMotion(false);
    const { container, rerender } = render(shown("Check the disk on db-01 and clean up old logs if it is nearly full", false));
    rerender(shown("Named Check disk space", true));
    const el = title(container);
    const copy = el.querySelector(".sr-only") as HTMLElement;
    expect(copy.parentElement).toBe(el);
    expect(el.classList.contains("relative")).toBe(true);
    expect(el.classList.contains("truncate")).toBe(true);
  });

  it("swaps at once for a change that was not made automatically, such as a rename", () => {
    reducedMotion(false);
    const { container, rerender } = render(shown("Backup failure on db-01", true));
    rerender(shown("My backup chat", false));
    expect(title(container).hasAttribute("data-cv-title-reveal")).toBe(false);
    expect(title(container).textContent).toBe("My backup chat");
  });

  it("swaps at once between two made texts", () => {
    reducedMotion(false);
    const { container, rerender } = render(shown("Backup failure on db-01", true));
    rerender(shown("Nginx restart on web-01", true));
    expect(title(container).hasAttribute("data-cv-title-reveal")).toBe(false);
  });

  it("swaps at once under reduced motion", () => {
    reducedMotion(true);
    const { container, rerender } = render(shown("Why did the nightly backup on db-01 fail", false));
    rerender(shown("Backup failure on db-01", true));
    expect(title(container).hasAttribute("data-cv-title-reveal")).toBe(false);
    expect(title(container).textContent).toBe("Backup failure on db-01");
    expect(container.querySelector(".animate-title-out, .animate-title-in")).toBeNull();
  });

  it("drops a reveal under way when the text changes again", () => {
    reducedMotion(false);
    const { container, rerender } = render(shown("Why did the nightly backup on db-01 fail", false));
    rerender(shown("Backup failure on db-01", true));
    rerender(shown("My backup chat", false));
    expect(title(container).hasAttribute("data-cv-title-reveal")).toBe(false);
    expect(title(container).textContent).toBe("My backup chat");
  });
});
