import { afterEach, describe, expect, it, vi } from "vitest";
import { prefersReducedMotion } from "../..";

afterEach(() => vi.unstubAllGlobals());

const systemAsksFor = (motion: string) => vi.stubGlobal("matchMedia", (query: string) => ({ matches: query === `(prefers-reduced-motion: ${motion})`, media: query }));

describe("prefersReducedMotion", () => {
  it("answers with what the person asked their system for, each time anew", () => {
    systemAsksFor("reduce");
    expect(prefersReducedMotion()).toBe(true);
    systemAsksFor("no-preference");
    expect(prefersReducedMotion()).toBe(false);
  });

  it("is false where the page cannot ask", () => {
    vi.stubGlobal("matchMedia", undefined);
    expect(prefersReducedMotion()).toBe(false);
  });
});
