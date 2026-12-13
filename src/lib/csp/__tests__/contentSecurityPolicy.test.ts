// @vitest-environment node
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import type { HtmlTagDescriptor, IndexHtmlTransformContext, Plugin, ResolvedConfig, UserConfig } from "vite";
import { describe, expect, it } from "vitest";
import {
  RELEASE_NOTES_ORIGIN,
  applyContentSecurityPolicy,
  contentSecurityPolicy,
  injectContentSecurityPolicy,
  inlineScriptHashes,
} from "../contentSecurityPolicy.mjs";
import { injectBootScript, loadBootScript } from "../../appearance/bootScript.mjs";

const REPO = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..", "..", "..", "..");
const SHELLS = ["index.html", "picker.html", "overlay.html"];
// vite.config.ts belongs to the node tsconfig project, so it is loaded by path rather than imported.
const VITE_CONFIG = path.join(REPO, "vite.config.ts");
const viteConfig = ((await import(/* @vite-ignore */ VITE_CONFIG)) as { default: UserConfig }).default;

function directives(policy: string): Map<string, string[]> {
  return new Map(
    policy.split(";").map((part) => {
      const [name, ...sources] = part.trim().split(/\s+/);
      return [name, sources];
    }),
  );
}

function policyOf(html: string): string {
  const match = html.match(/<meta http-equiv="Content-Security-Policy" content="([^"]*)"/);
  if (!match) throw new Error("no policy meta");
  return match[1];
}

const sha256 = (text: string) => `'sha256-${crypto.createHash("sha256").update(text, "utf8").digest("base64")}'`;

describe("the packaged policy", () => {
  const policy = directives(contentSecurityPolicy({ dev: false, scriptHashes: ["'sha256-abc='"] }));

  it("runs only the app's own bundles and the hashed inline scripts", () => {
    expect(policy.get("script-src")).toEqual(["'self'", "'sha256-abc='"]);
    expect(policy.get("default-src")).toEqual(["'none'"]);
    expect(policy.get("object-src")).toEqual(["'none'"]);
    expect(policy.get("base-uri")).toEqual(["'none'"]);
    expect(policy.get("form-action")).toEqual(["'none'"]);
  });

  it("allows no eval, no inline script and no remote script", () => {
    const text = contentSecurityPolicy({ dev: false, scriptHashes: [] });
    expect(text).not.toContain("unsafe-eval");
    expect(policy.get("script-src")).not.toContain("'unsafe-inline'");
    expect(policy.get("script-src")?.some((source) => /^(https?:|wss?:|\*|data:|blob:)/.test(source))).toBe(false);
  });

  it("reaches out only to the published release notes", () => {
    expect(policy.get("connect-src")).toEqual(["'self'", RELEASE_NOTES_ORIGIN]);
    expect(policy.get("img-src")).toEqual(["'self'", "data:", RELEASE_NOTES_ORIGIN]);
    expect(policy.has("frame-src")).toBe(false);
  });
});

describe("the dev server policy", () => {
  it("adds only Vite's inline preamble and its HMR socket", () => {
    const dev = directives(contentSecurityPolicy({ dev: true }));
    const packaged = directives(contentSecurityPolicy({ dev: false }));
    expect(dev.get("script-src")).toEqual(["'self'", "'unsafe-inline'"]);
    expect(dev.get("connect-src")).toEqual(["'self'", "ws:", RELEASE_NOTES_ORIGIN]);
    for (const [name, sources] of packaged) {
      if (name !== "script-src" && name !== "connect-src") expect(dev.get(name)).toEqual(sources);
    }
  });

  it("carries no hashes, which would switch 'unsafe-inline' off", () => {
    const html = applyContentSecurityPolicy("<html><head><script>a()</script></head></html>", { dev: true, fileName: "x.html" });
    expect(policyOf(html)).not.toContain("sha256-");
  });
});

describe("inlineScriptHashes", () => {
  it("hashes each inline script's exact text and skips scripts with a src", () => {
    const html = `<head><script>one()</script><script type="module" src="./a.js"></script><script type="module">\n two()\n</script></head>`;
    expect(inlineScriptHashes(html)).toEqual([sha256("one()"), sha256("\n two()\n")]);
  });
});

describe("injectContentSecurityPolicy", () => {
  it("goes right after the charset when the charset comes first", () => {
    const html = `<html><head>\n<meta charset="UTF-8" />\n<title>t</title><script>x()</script></head></html>`;
    const out = injectContentSecurityPolicy(html, "default-src 'none'", "a.html");
    expect(out.indexOf("Content-Security-Policy")).toBeGreaterThan(out.indexOf("charset"));
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("<script"));
  });

  it("goes right after <head> when a script comes before the charset", () => {
    const html = `<html><head><script type="module" src="/@vite/client"></script><meta charset="UTF-8" /></head></html>`;
    const out = injectContentSecurityPolicy(html, "default-src 'none'", "a.html");
    expect(out.indexOf("Content-Security-Policy")).toBeLessThan(out.indexOf("<script"));
  });

  it("refuses a page with no head", () => {
    expect(() => injectContentSecurityPolicy("<html><body></body></html>", "x", "a.html")).toThrow(/a\.html has no <head>/);
  });
});

describe("the conduit-content-security-policy Vite plugin", () => {
  const plugin = (viteConfig.plugins ?? []).flat().find((p: unknown) => (p as Plugin | null)?.name === "conduit-content-security-policy") as Plugin;

  function transform(command: "build" | "serve", html: string, file: string): string {
    (plugin.configResolved as (config: Pick<ResolvedConfig, "command">) => void)({ command });
    const hook = plugin.transformIndexHtml as { order: string; handler: (html: string, ctx: IndexHtmlTransformContext) => string | HtmlTagDescriptor[] };
    return hook.handler(html, { filename: path.join(REPO, file), path: `/${file}` } as IndexHtmlTransformContext) as string;
  }

  it("runs after every other HTML transform", () => {
    expect((plugin.transformIndexHtml as { order: string }).order).toBe("post");
  });

  it.each(SHELLS)("lets %s run its appearance boot script and nothing else inline when packaged", (file) => {
    const shell = fs.readFileSync(path.join(REPO, file), "utf8");
    const built = injectBootScript(shell, loadBootScript(), file);
    const out = transform("build", built, file);
    const scripts = directives(policyOf(out)).get("script-src") ?? [];
    const boot = built.match(/<script>([\s\S]*?)<\/script>/)?.[1] ?? "";
    expect(scripts).toEqual(["'self'", sha256(boot)]);
  });

  it("gives the dev server its own policy", () => {
    const out = transform("serve", fs.readFileSync(path.join(REPO, "index.html"), "utf8"), "index.html");
    expect(policyOf(out)).toBe(contentSecurityPolicy({ dev: true }));
  });
});
