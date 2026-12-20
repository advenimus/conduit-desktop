// The Content-Security-Policy of the app's own pages (index, picker, overlay), added to every HTML shell
// by the conduitContentSecurityPolicy() Vite plugin. Plain ESM for Node, so vite.config.ts can import it;
// never imported by renderer code. Web sessions load other sites in their own views and never get it.
import crypto from "node:crypto";

// The What's New dialog reads its manifest and demo GIFs from the published release notes.
export const RELEASE_NOTES_ORIGIN = "https://raw.githubusercontent.com";

const INLINE_SCRIPT = /<script\b([^>]*)>([\s\S]*?)<\/script\s*>/gi;
const HAS_SRC = /\bsrc\s*=/i;
const CHARSET_META = /<meta\s+charset=[^>]*>/i;
const HEAD_OPEN = /<head\b[^>]*>/i;

/** The 'sha256-…' source of every inline <script> in the page, in page order. */
export function inlineScriptHashes(html) {
  const hashes = [];
  for (const [, attributes, body] of html.matchAll(INLINE_SCRIPT)) {
    if (HAS_SRC.test(attributes)) continue;
    hashes.push(`'sha256-${crypto.createHash("sha256").update(body, "utf8").digest("base64")}'`);
  }
  return hashes;
}

/**
 * Packaged pages run only their own bundles and the hashed inline scripts. The dev server adds what
 * Vite needs: its inline React refresh preamble ('unsafe-inline', which a hash would switch off) and
 * the HMR websocket. Styles stay 'unsafe-inline': React style props, xterm and the splash set them.
 */
export function contentSecurityPolicy({ dev, scriptHashes = [] }) {
  const scripts = dev ? ["'self'", "'unsafe-inline'"] : ["'self'", ...scriptHashes];
  const connect = dev ? ["'self'", "ws:", RELEASE_NOTES_ORIGIN] : ["'self'", RELEASE_NOTES_ORIGIN];
  return [
    "default-src 'none'",
    `script-src ${scripts.join(" ")}`,
    "style-src 'self' 'unsafe-inline'",
    `img-src 'self' data: ${RELEASE_NOTES_ORIGIN}`,
    "media-src 'self' data:",
    "font-src 'self' data:",
    `connect-src ${connect.join(" ")}`,
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");
}

/**
 * Puts the policy's <meta> ahead of every script it covers: after the charset when that comes first
 * (the packaged pages), else straight after <head> (the dev server puts Vite's scripts first).
 */
export function injectContentSecurityPolicy(html, policy, fileName) {
  const meta = `<meta http-equiv="Content-Security-Policy" content="${policy}" />`;
  const head = html.match(HEAD_OPEN);
  if (!head || head.index === undefined) throw new Error(`${fileName} has no <head> for the Content-Security-Policy`);
  const firstScript = html.search(/<script\b/i);
  const charset = html.match(CHARSET_META);
  const anchor = charset && charset.index !== undefined && (firstScript < 0 || charset.index < firstScript) ? charset : head;
  const at = anchor.index + anchor[0].length;
  if (firstScript >= 0 && firstScript < at) throw new Error(`${fileName} runs a script before the Content-Security-Policy`);
  return `${html.slice(0, at)}\n    ${meta}${html.slice(at)}`;
}

/** The finished page with its policy: hashes the page's inline scripts when packaged. */
export function applyContentSecurityPolicy(html, { dev, fileName }) {
  const policy = contentSecurityPolicy({ dev, scriptHashes: dev ? [] : inlineScriptHashes(html) });
  return injectContentSecurityPolicy(html, policy, fileName);
}
