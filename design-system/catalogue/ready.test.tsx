import { cleanup, render, waitFor } from "@testing-library/react";
import { afterEach, expect, it } from "vitest";
import { App } from "./App";

const READY = "data-catalogue-ready";

afterEach(() => {
  cleanup();
  window.history.replaceState(null, "", "/");
});

// A file of its own: a test that ran before would have loaded the icon sets already.
it(
  "says it is ready for its picture only when every set the Icons page shows is drawn",
  async () => {
    let drawnWhenReady: Record<string, string> | undefined;
    const watch = new MutationObserver(() => {
      if (!document.documentElement.hasAttribute(READY)) return;
      drawnWhenReady ??= Object.fromEntries([...document.querySelectorAll("[data-catalogue-pack]")].map((row) => [row.getAttribute("data-catalogue-pack"), row.innerHTML]));
    });
    watch.observe(document.documentElement, { attributes: true, attributeFilter: [READY] });

    window.history.replaceState(null, "", "/?part=Icons&bare=");
    render(<App />);
    await waitFor(() => expect(drawnWhenReady).toBeDefined(), { timeout: 30_000 });
    watch.disconnect();

    const { phosphor, ...others } = drawnWhenReady ?? {};
    expect(Object.keys(others).sort()).toEqual(["fluent", "hugeicons", "lucide", "material", "tabler"]);
    expect(Object.keys(others).filter((id) => others[id] === phosphor)).toEqual([]);
  },
  60_000,
);
