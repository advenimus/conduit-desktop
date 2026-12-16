import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";

const PUBLISHED = "https://raw.githubusercontent.com/advenimus/conduit-desktop/main/release-notes";

const app = { version: "1.0.0" };
vi.mock("../../../lib/electron", () => ({
  invoke: async (cmd: string) => (cmd === "app_get_version" ? app.version : null),
}));

// The hook caches the manifest per module, so each test loads a fresh copy.
async function loadHook() {
  vi.resetModules();
  return import("../useReleaseNotes");
}

beforeEach(() => {
  app.version = "1.0.0";
  vi.spyOn(console, "log").mockImplementation(() => {});
  vi.spyOn(console, "warn").mockImplementation(() => {});
  vi.spyOn(console, "error").mockImplementation(() => {});
});

afterEach(() => {
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("releaseNotesBase", () => {
  it("reads the local folder only in a preview dev run", async () => {
    const { releaseNotesBase } = await loadHook();
    expect(releaseNotesBase(true, "preview")).toBe("./release-notes");
    expect(releaseNotesBase(true, "")).toBe("./release-notes");
    expect(releaseNotesBase(true, undefined)).toBe("./release-notes");
  });

  it("reads the published notes in a production dev run and in packaged builds", async () => {
    const { releaseNotesBase } = await loadHook();
    expect(releaseNotesBase(true, "production")).toBe(PUBLISHED);
    expect(releaseNotesBase(false, "preview")).toBe(PUBLISHED);
    expect(releaseNotesBase(false, "production")).toBe(PUBLISHED);
  });
});

describe("useReleaseNotes", () => {
  it("loads the releases from a valid manifest", async () => {
    const manifest = { schema_version: 1, releases: [{ version: "1.0.0", title: "First", highlights: [] }] };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(manifest), { status: 200 })));
    const { useReleaseNotes } = await loadHook();
    const { result } = renderHook(() => useReleaseNotes());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.error).toBeNull();
    expect(result.current.releases.map((r) => r.title)).toEqual(["First"]);
  });

  it("leaves out releases newer than the running build, so notes merged ahead of a release stay hidden", async () => {
    const manifest = {
      schema_version: 1,
      releases: [
        { version: "0.19.0", title: "Next", highlights: [] },
        { version: "0.19.0-beta.1", title: "Beta", highlights: [] },
        { version: "0.18.3", title: "Current", highlights: [] },
        { version: "0.18.1", title: "Older", highlights: [] },
      ],
    };
    vi.stubGlobal("fetch", vi.fn(async () => new Response(JSON.stringify(manifest), { status: 200 })));
    app.version = "0.18.3";
    const { useReleaseNotes } = await loadHook();
    const { result } = renderHook(() => useReleaseNotes());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.releases.map((r) => r.title)).toEqual(["Current", "Older"]);
  });

  it("says the manifest is missing when the server answers with an HTML page", async () => {
    const html = "<!doctype html><html><body>app</body></html>";
    vi.stubGlobal("fetch", vi.fn(async () => new Response(html, { status: 200, headers: { "Content-Type": "text/html" } })));
    const { useReleaseNotes } = await loadHook();
    const { result } = renderHook(() => useReleaseNotes());
    await waitFor(() => expect(result.current.loading).toBe(false));
    expect(result.current.releases).toEqual([]);
    expect(result.current.error).toMatch(/^Release notes manifest is missing or not valid JSON/);
  });
});

describe("getMediaUrl", () => {
  it("gives the light capture in light mode when the release has one, else the dark one", async () => {
    const { getMediaUrl } = await loadHook();
    expect(getMediaUrl({ version: "1.0.0", hasLightMedia: true }, "light")).toMatch(/\/v1\.0\.0\/demo-light\.gif$/);
    expect(getMediaUrl({ version: "1.0.0", hasLightMedia: true }, "dark")).toMatch(/\/v1\.0\.0\/demo\.gif$/);
    expect(getMediaUrl({ version: "0.9.0" }, "light")).toMatch(/\/v0\.9\.0\/demo\.gif$/);
  });
});
