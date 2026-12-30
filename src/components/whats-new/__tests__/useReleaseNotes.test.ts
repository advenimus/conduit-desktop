import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { renderHook, waitFor } from "@testing-library/react";
import { whatsNewAutoOpen } from "../../../lib/updateChannel";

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
  vi.doUnmock("../../../../release-notes/held.json");
  vi.doUnmock("../../../../release-notes/manifest.json");
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe("a beta that shares its upcoming release entry", () => {
  const beta = "1.0.0-beta.1";
  const next = {
    version: "1.0.0", betaVersions: [beta], date: "2026-12-19",
    title: "Shared notes", summary: "New features", highlights: [{ text: "Try this" }],
    hasMedia: true, hasLightMedia: true,
  };
  const history = ["0.18.3", "0.18.1", "0.18.0", "0.17.0", "0.16.0"].map(version => ({
    version, title: version, highlights: [],
  }));
  beforeEach(() => {
    vi.doMock("../../../../release-notes/held.json", () => ({ default: { schema_version: 1, releases: [next] } }));
    vi.doMock("../../../../release-notes/manifest.json", () => ({
      default: { schema_version: 1, releases: [next, { ...next, version: beta }, ...history] },
    }));
  });

  it("opens once with the shared notes, both local demos and four older releases even offline", async () => {
    app.version = beta;
    vi.stubGlobal("fetch", vi.fn().mockRejectedValue(new Error("offline")));
    const { loadReleaseNotes, useReleaseNotes, getMediaUrl } = await loadHook();
    const releases = await loadReleaseNotes();
    expect(releases?.map(r => r.version)).toEqual([beta, "0.18.3", "0.18.1", "0.18.0", "0.17.0"]);
    expect(releases?.[0]).toMatchObject({ ...next, version: beta });
    expect(whatsNewAutoOpen(beta, "0.18.3", releases)).toBe("open");
    expect(whatsNewAutoOpen(beta, beta, releases)).toBe("skip");
    const { result } = renderHook(() => useReleaseNotes());
    expect(result.current.error).toBeNull();
    expect(result.current.releases).toEqual(releases);
    const entry = result.current.releases[0];
    expect(getMediaUrl(entry, "light")).toMatch(/v1\.0\.0\/demo-light\.gif$/);
    expect(getMediaUrl(entry, "dark")).toMatch(/v1\.0\.0\/demo\.gif$/);
    expect(fetch).not.toHaveBeenCalled();
  });

  it.each(["0.18.3", "1.0.0-beta.2", "1.0.0", "1.1.0-beta.1"])("keeps the held entry out of %s", async version => {
    app.version = version;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ schema_version: 1, releases: history })));
    const { loadReleaseNotes } = await loadHook();
    expect(await loadReleaseNotes()).toEqual(history);
  });

  it("shows the promoted stable entry once, without a second card for its beta", async () => {
    app.version = next.version;
    vi.stubGlobal("fetch", vi.fn(async () => Response.json({ schema_version: 1, releases: [next, ...history] })));
    const { loadReleaseNotes } = await loadHook();
    const releases = await loadReleaseNotes();
    expect(releases?.map(r => r.version)).toEqual(["1.0.0", "0.18.3", "0.18.1", "0.18.0", "0.17.0"]);
  });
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
        { version: "1.0.0", title: "Next", highlights: [] },
        { version: "1.0.0-beta.1", title: "Beta", highlights: [] },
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
