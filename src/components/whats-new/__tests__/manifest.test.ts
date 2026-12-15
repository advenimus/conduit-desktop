import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReleaseNotesManifest } from "../../../types/whats-new";

const read = (path: string): string => readFileSync(resolve(__dirname, "../../../../", path), "utf8");
const manifest = JSON.parse(read("release-notes/manifest.json")) as ReleaseNotesManifest;
const appVersion = (JSON.parse(read("package.json")) as { version: string }).version;

describe("release notes manifest", () => {
  it("leads with the notes for the version this app is building", () => {
    expect(manifest.releases[0].version).toBe(appVersion.replace(/-.*$/, ""));
  });

  it("lists releases newest first with a title, summary and highlights", () => {
    const versions = manifest.releases.map((r) => r.version.split(".").map(Number));
    for (let i = 1; i < versions.length; i++) {
      const [a, b] = [versions[i - 1], versions[i]];
      const newer = a[0] - b[0] || a[1] - b[1] || a[2] - b[2];
      expect(newer).toBeGreaterThan(0);
    }
    for (const r of manifest.releases) {
      expect(r.title).not.toBe("");
      expect(r.summary).not.toBe("");
      expect(r.highlights.length).toBeGreaterThan(0);
    }
  });

  it("only points at a demo.gif (and demo-light.gif) that exists when it claims media", () => {
    for (const r of manifest.releases.filter((x) => x.hasMedia)) {
      expect(() => readFileSync(resolve(__dirname, "../../../../release-notes", `v${r.version}`, "demo.gif"))).not.toThrow();
    }
    for (const r of manifest.releases.filter((x) => x.hasLightMedia)) {
      expect(r.hasMedia).toBe(true);
      expect(() => readFileSync(resolve(__dirname, "../../../../release-notes", `v${r.version}`, "demo-light.gif"))).not.toThrow();
    }
  });

  it("titles every release in sentence case; only names keep their capitals", () => {
    const NAMES = new Set(["macOS", "MCP", "Conduit", "Mobile", "Linux", "Dock"]);
    for (const r of manifest.releases) {
      const later = r.title.split(/\s+/).slice(1).filter((w) => /^[A-Z]/.test(w) && !NAMES.has(w.replace(/[^A-Za-z]/g, "")));
      expect(later, r.title).toEqual([]);
    }
  });
});
