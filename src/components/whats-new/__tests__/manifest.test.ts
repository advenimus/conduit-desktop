import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import type { ReleaseNotesManifest } from "../../../types/whats-new";
import { bundledDemo } from "../bundledDemos";

const read = (path: string): string => readFileSync(resolve(__dirname, "../../../../", path), "utf8");
const manifest = JSON.parse(read("release-notes/manifest.json")) as ReleaseNotesManifest;
// The next release's entry waits here until its tag: released apps show the newest manifest entry whatever its version.
const held = JSON.parse(read("release-notes/held.json")) as ReleaseNotesManifest;
const released = (version: string) => !/-/.test(version);
const appVersion = (JSON.parse(read("package.json")) as { version: string }).version;

describe("release notes manifest", () => {
  it("opts in exact beta builds once and bundles their shared media without publishing the beta", () => {
    const optedIn = new Set<string>();
    for (const entry of held.releases) {
      for (const beta of entry.betaVersions ?? []) {
        expect(beta.split("-beta.")[0]).toBe(entry.version);
        expect(beta).toMatch(/-beta\.\d+$/);
        expect(optedIn.has(beta)).toBe(false);
        optedIn.add(beta);
        expect(manifest.releases.some(r => r.version === beta)).toBe(false);
        if (entry.hasMedia) expect(bundledDemo(entry.version, "demo.gif")).toContain(`/v${entry.version}/demo.gif`);
        if (entry.hasLightMedia) expect(bundledDemo(entry.version, "demo-light.gif")).toContain(`/v${entry.version}/demo-light.gif`);
      }
    }
  });

  it("holds the notes for the version this app is building until it is a release, then leads with them", () => {
    const building = appVersion.replace(/-.*$/, "");
    if (released(appVersion)) expect(manifest.releases[0].version).toBe(building);
    else expect([...held.releases, ...manifest.releases].map((r) => r.version)).toContain(building);
  });

  it("publishes no entry for the release this beta leads to, or any later one", () => {
    const building = appVersion.replace(/-.*$/, "").split(".").map(Number);
    const top = manifest.releases[0].version.split(".").map(Number);
    const order = top[0] - building[0] || top[1] - building[1] || top[2] - building[2];
    if (released(appVersion)) expect(order).toBeLessThanOrEqual(0);
    else expect(order).toBeLessThan(0);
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
    for (const r of [...held.releases, ...manifest.releases].filter((x) => x.hasMedia)) {
      expect(() => readFileSync(resolve(__dirname, "../../../../release-notes", `v${r.version}`, "demo.gif"))).not.toThrow();
    }
    for (const r of [...held.releases, ...manifest.releases].filter((x) => x.hasLightMedia)) {
      expect(r.hasMedia).toBe(true);
      expect(() => readFileSync(resolve(__dirname, "../../../../release-notes", `v${r.version}`, "demo-light.gif"))).not.toThrow();
    }
  });

  it("titles every release in sentence case; only names keep their capitals", () => {
    const NAMES = new Set(["macOS", "MCP", "Conduit", "Mobile", "Linux", "Dock"]);
    for (const r of [...held.releases, ...manifest.releases]) {
      const later = r.title.split(/\s+/).slice(1).filter((w) => /^[A-Z]/.test(w) && !NAMES.has(w.replace(/[^A-Za-z]/g, "")));
      expect(later, r.title).toEqual([]);
    }
  });
});
