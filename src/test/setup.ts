import "@testing-library/jest-dom";
import { beforeAll } from "vitest";

// jsdom has neither API; components that read the system theme or observe their size need them to render.
if (typeof window !== "undefined") {
  if (typeof window.matchMedia !== "function") {
    window.matchMedia = (query: string): MediaQueryList => ({
      matches: false,
      media: query,
      onchange: null,
      addListener: () => undefined,
      removeListener: () => undefined,
      addEventListener: () => undefined,
      removeEventListener: () => undefined,
      dispatchEvent: () => false,
    });
  }
  if (typeof window.ResizeObserver !== "function") {
    window.ResizeObserver = class ResizeObserverStub {
      observe(): void {}
      unobserve(): void {}
      disconnect(): void {}
    };
  }
}

// What main.tsx does before the first render. Imported late: a module loaded by a setup file cannot be mocked by a test.
if (typeof document !== "undefined") {
  beforeAll(async () => {
    const [{ setDesignHost }, { conduitHost }] = await Promise.all([import("../../design-system/host"), import("../lib/designHost")]);
    setDesignHost(conduitHost);
  });
}
